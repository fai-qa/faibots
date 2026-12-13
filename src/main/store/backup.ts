// The single-instance profile lock covers all of these operations. Nothing
// opens a working copy as user data, even if the previous process died.
import { createHash } from 'node:crypto'
import { closeSync, constants, copyFileSync, linkSync, lstatSync, openSync, readdirSync, readSync, renameSync, unlinkSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Db } from './db'

export interface VerifiedBackup {
  path: string
  stamp: string
  files: { backup: string; live: string; hash: string }[]
  hash: string
}

const SIDECARS = ['-wal', '-shm', '-journal']
const stageFor = (path: string) => path + '.faibots-stage'
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false })

/** Stream large profiles in bounded chunks, including during verification. */
export function sha256File(path: string): string {
  const fd = openSync(path, 'r')
  try {
    const hash = createHash('sha256')
    const buffer = Buffer.allocUnsafe(256 * 1024)
    for (;;) {
      const count = readSync(fd, buffer, 0, buffer.length, null)
      if (!count) return hash.digest('hex')
      hash.update(buffer.subarray(0, count))
    }
  } finally { closeSync(fd) }
}

function removeScratch(path: string): void {
  const info = stat(path)
  if (!info) return
  if (!info.isFile()) throw new Error('Unexpected item in the database working area. Keep the data folder intact.')
  unlinkSync(path)
}

function requireClosed(path: string): void {
  if (SIDECARS.some(suffix => stat(path + suffix))) {
    throw new Error('The database is still in use or needs SQLite recovery. Close other copies of faibots and reopen the app.')
  }
}

/** The live filename is the commit point. Never select a backup by date or
 *  open an abandoned working copy, which can contain just part of an upgrade. */
export function prepareDatabasePath(path: string): boolean {
  const live = stat(path)
  const stage = stageFor(path)
  if (live && !live.isFile()) throw new Error('The database path is not a regular file. Keep the data folder intact.')
  if (!live?.size) {
    const name = basename(path)
    if (SIDECARS.some(suffix => stat(path + suffix)) || ['', ...SIDECARS].some(suffix => stat(stage + suffix)) ||
        readdirSync(dirname(path)).some(file => file.startsWith(name + '.backup-'))) {
      throw new Error('The database is missing or empty. Keep the data folder and its recovery files intact. No new database was created.')
    }
  }
  if (live) discardStage(stage)
  return !!live
}

function discardStage(stage: string): void {
  for (const suffix of [...SIDECARS, '']) removeScratch(stage + suffix)
}

function checkpoint(db: Db): void {
  const row = db.prepare('pragma wal_checkpoint(truncate)').get()
  if (row?.busy !== 0) {
    throw new Error('Database checkpoint could not finish. Close other database connections and try again.')
  }
}

/** WAL is folded into the main file. Keep sidecars for inspection, but
 * publish the main backup name only after every copy has been verified. */
export function createVerifiedBackup(db: Db, path: string, opts: { stamp?: string } = {}): VerifiedBackup {
  if (path === ':memory:') throw new Error('cannot back up an in-memory database')
  checkpoint(db)
  const stamp = opts.stamp ?? new Date().toISOString().replace(/[:.]/g, '-')
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(stamp)) throw new Error('Invalid backup name')
  const files: VerifiedBackup['files'] = []
  const stage = stageFor(path)
  try {
    for (const suffix of ['-wal', '-shm', '']) {
      const live = path + suffix
      const info = stat(live)
      if (!info && suffix) continue
      if (!info?.isFile() || (suffix === '-wal' && info.size !== 0)) {
        throw new Error('The database could not be checkpointed safely. Close other database tools before trying again.')
      }
      const backup = live + '.backup-' + stamp
      copyFileSync(live, stage, constants.COPYFILE_EXCL)
      try {
        const hash = sha256File(live)
        if (sha256File(stage) !== hash) throw new Error('Backup verification failed: ' + live)
        // Publish a complete file without overwriting an existing stamp.
        linkSync(stage, backup)
        files.push({ backup, live, hash })
      } finally { unlinkSync(stage) }
    }
    const main = files.at(-1)!
    return { path, stamp, files, hash: main.hash }
  } catch (error) {
    for (const file of files) {
      try { unlinkSync(file.backup) } catch { /* Never remove another attempt's files. */ }
    }
    throw error
  }
}

/** Both upgrades and restores use one publication operation. Check the source
 * set before touching the destination. The only payload needed after a
 * successful TRUNCATE checkpoint is the database itself. Never replay a
 * different generation's WAL or reuse its shared memory. */
export function restoreVerifiedBackup(backup: VerifiedBackup, upgrade?: (db: Db) => void): void {
  const { path } = backup
  const main = backup.files.find(file => file.live === path)
  if (!main || main.hash !== backup.hash || !/^[A-Za-z0-9_-]{1,80}$/.test(backup.stamp)) throw new Error('Invalid database backup')
  for (const file of backup.files) {
    const source = stat(file.backup)
    if (!source?.isFile() || ![path, path + '-wal', path + '-shm'].includes(file.live) ||
        file.backup !== file.live + '.backup-' + backup.stamp ||
        (file.live === path + '-wal' && source.size !== 0) || sha256File(file.backup) !== file.hash) {
      throw new Error('Backup changed before restore: ' + file.backup)
    }
  }
  requireClosed(path)
  const live = stat(path)
  if (live && !live.isFile()) throw new Error('Cannot restore over an unexpected database path.')
  const stage = stageFor(path)
  discardStage(stage)
  try {
    copyFileSync(main.backup, stage, constants.COPYFILE_EXCL)
    if (sha256File(stage) !== backup.hash) throw new Error('Restore verification failed. The saved database is unchanged.')
    const db = new DatabaseSync(stage, { readOnly: !upgrade })
    try {
      if (upgrade) {
        db.exec('pragma foreign_keys = on')
        upgrade(db)
        checkpoint(db)
      }
      const result = db.prepare('pragma integrity_check(1)').get()
      if (result?.integrity_check !== 'ok' || db.prepare('pragma foreign_key_check').get()) {
        throw new Error('Database checks failed. The previous database has been kept.')
      }
    } finally { db.close() }
    // Read-only SQLite can leave empty sidecars. A nonempty WAL must never
    // be discarded while publishing a database that might still need it.
    if (stat(stage + '-wal')?.size || stat(stage + '-journal')) throw new Error('Incomplete database checkpoint')
    removeScratch(stage + '-wal')
    removeScratch(stage + '-shm')
    if (!upgrade && sha256File(stage) !== backup.hash) throw new Error('Restore verification failed')
    requireClosed(path)
    if (upgrade && sha256File(path) !== backup.hash) throw new Error('The live database changed during the upgrade. Please try again.')
    renameSync(stage, path)
  } catch (error) {
    try { discardStage(stage) } catch { /* Startup retries scratch cleanup under the profile lock. */ }
    throw error
  }
}
