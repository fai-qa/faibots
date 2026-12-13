// Startup migrations run under the profile's single-instance lock. Keep exclusive
// writer access through backup, migration and any restore. A WAL checkpoint
// alone cannot prevent another writer from changing the files during a copy.

import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, readFileSync, unlinkSync } from 'node:fs'
import type { Db } from './db'

export interface VerifiedBackup {
  /** Timestamp suffix shared by every file of this backup. */
  stamp: string
  /** backup path -> live path, for the main file and any -wal/-shm sidecars that existed. */
  files: { backup: string; live: string; hash: string }[]
  /** sha256 of the main database file at backup time. */
  hash: string
}

const SIDECARS = ['', '-wal', '-shm']

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function verifyCopy(from: string, to: string, action: 'Backup' | 'Restore', hash = sha256File(from)): string {
  if (sha256File(to) !== hash) {
    throw new Error(`${action} verification failed: ${to} is not a byte-for-byte copy of ${from}`)
  }
  return hash
}

/**
 * A verified, timestamped copy of the database at `path`, taken while `db` is open.
 * WAL content is checkpointed first so the main file alone is a complete snapshot; any
 * -wal/-shm sidecars on disk are copied too, so a restore can put back the exact file set.
 */
export function createVerifiedBackup(db: Db, path: string, opts: { stamp?: string } = {}): VerifiedBackup {
  if (path === ':memory:') throw new Error('cannot back up an in-memory database')
  // Fold any WAL content left by the previous process into the main file, so the copied
  // main file is a consistent snapshot even if its sidecars are lost.
  // SQLite reports a blocked checkpoint as a result row, not an exception.
  // Hashing a copy of the stale main file would still pass verification.
  const checkpoint = db.prepare('pragma wal_checkpoint(truncate)').get()
  if (checkpoint?.busy !== 0) {
    throw new Error('Database checkpoint could not finish. Close other database connections and try again.')
  }
  const stamp = opts.stamp ?? new Date().toISOString().replace(/[:.]/g, '-')
  const files: VerifiedBackup['files'] = []
  const created: string[] = []
  try {
    for (const sidecar of SIDECARS) {
      const live = `${path}${sidecar}`
      if (!existsSync(live)) continue
      const backup = `${live}.backup-${stamp}`
      copyFileSync(live, backup, constants.COPYFILE_EXCL)
      created.push(backup)
      files.push({ backup, live, hash: verifyCopy(live, backup, 'Backup') })
    }
    const main = files.find(f => f.live === path)
    if (!main) throw new Error(`Database file ${path} is missing`)
    return { stamp, files, hash: main.hash }
  } catch (error) {
    // A stamp can collide with an earlier backup. Only remove copies this
    // attempt created, including one whose hash could not be read.
    for (const file of created) {
      try { unlinkSync(file) } catch { /* Preserve the original backup error. */ }
    }
    throw error
  }
}

/** Check the complete set before replacing even the first file, then verify each restored copy. */
export function restoreVerifiedBackup(backup: VerifiedBackup): void {
  for (const { backup: from, hash } of backup.files) {
    if (sha256File(from) !== hash) throw new Error(`Backup changed before restore: ${from}`)
  }
  for (const { backup: from, live: to, hash } of backup.files) {
    copyFileSync(from, to)
    verifyCopy(from, to, 'Restore', hash)
  }
}
