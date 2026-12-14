import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { build } from 'vite'
import { createVerifiedBackup, restoreVerifiedBackup, sha256File } from '../src/main/store/backup'
import { openDatabase, schemaVersion, transaction } from '../src/main/store/db'

const root = mkdtempSync(join(tmpdir(), 'faibots-recovery-'))
// These real SQLite checkpoints and file replacements share the same disk
// budget as the migration rehearsal. Worker kill deadlines stay independent.
const diskRecovery = { timeout: 20_000 }
const initial = ['create table notes(id integer primary key); insert into notes values (1)']
const updated = [...initial, 'insert into notes values (2)', 'insert into notes values (3)']
function profile() {
  const path = join(mkdtempSync(join(root, 'case-')), 'test.db')
  openDatabase(path, initial).close()
  return path
}
function check(db: DatabaseSync, version: number, notes: number[]) {
  try {
    expect(schemaVersion(db)).toBe(version)
    expect(db.prepare('select id from notes order by id').all().map(row => row.id)).toEqual(notes)
    expect(db.prepare('pragma integrity_check').all()).toEqual([{ integrity_check: 'ok' }])
    expect(db.prepare('pragma foreign_key_check').all()).toEqual([])
  } finally { db.close() }
}

beforeAll(async () => {
  await build({ configFile: false, logLevel: 'silent', resolve: { alias: { '@shared': resolve('src/shared') } },
    ssr: { noExternal: true }, build: { ssr: resolve('tests/fixtures/recovery-worker.ts'), target: 'node24',
      outDir: root, emptyOutDir: false, rollupOptions: { output: { entryFileNames: 'recovery.mjs' } } } })
}, 30_000)
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))

it.each(['wal', 'partial-backup', 'backup-linked', 'mid-upgrade', 'before-upgrade', 'after-upgrade',
  'partial-restore', 'before-restore', 'after-restore'])('reopens a complete generation after forced exit at %s', async phase => {
  const path = profile()
  const child = spawn(process.execPath, [join(root, 'recovery.mjs'), path, phase],
    { windowsHide: true, timeout: 15_000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] })
  let killed = false, out = '', err = ''
  child.stderr.on('data', bytes => { err += String(bytes) })
  child.stdout.on('data', bytes => {
    out += String(bytes)
    if (out === 'ready' && !child.killed) killed = child.kill('SIGKILL')
  })
  const [code] = await once(child, 'close')
  expect(killed, err).toBe(true)
  expect(code).not.toBe(0)
  const old = phase === 'wal' ? [1, 4] : ['partial-restore', 'before-restore'].includes(phase) ? [1, 5] : [1]
  if (phase === 'after-upgrade') check(openDatabase(path, updated), 3, [1, 2, 3])
  else check(openDatabase(path, initial), 1, old)
  expect(readdirSync(join(path, '..')).some(name => name.includes('.faibots-stage'))).toBe(false)
  const result = [...old, 2, 3].sort()
  check(openDatabase(path, updated), 3, result)
  check(openDatabase(path, updated), 3, result)
}, 25_000)

it.each(['full-restore', 'locked-restore'])('keeps live bytes intact and can retry after %s', async phase => {
  const path = profile()
  await promisify(execFile)(process.execPath, [join(root, 'recovery.mjs'), path, phase], { windowsHide: true, timeout: 15_000 })
  check(openDatabase(path, initial), 1, [1])
}, 25_000)

it('retains the disk-full error when SQLite already rolled back every savepoint', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('create table payload(data blob); pragma max_page_count = 4')
    expect(() => transaction(db, () => transaction(db, () => {
      db.exec('insert into payload values(zeroblob(40960))')
    }))).toThrow(/database or disk is full/)
    expect(db.isTransaction).toBe(false)
    expect(db.prepare('select count(*) as n from payload').get()).toEqual({ n: 0 })
  } finally { db.close() }
})

it('does not publish an upgrade with broken foreign keys', diskRecovery, () => {
  const path = profile()
  const db = new DatabaseSync(path)
  let backup
  try { backup = createVerifiedBackup(db, path) } finally { db.close() }
  expect(() => restoreVerifiedBackup(backup, staged => {
    // Disable enforcement before the transaction so the invalid row reaches
    // the real post-upgrade foreign_key_check in one committed change.
    staged.exec('pragma foreign_keys = off')
    transaction(staged, () => staged.exec('create table links(id references notes(id)); insert into links values (99)'))
  })).toThrow(/checks failed/)
  expect(sha256File(path)).toBe(backup.hash)
  expect(existsSync(path + '.faibots-stage')).toBe(false)
  check(openDatabase(path, initial), 1, [1])
})

it('leaves no partial schema when the initial installation fails', diskRecovery, () => {
  const path = join(root, 'install.db')
  expect(() => openDatabase(path, [...initial, 'invalid SQL'])).toThrow()
  const db = new DatabaseSync(path)
  try {
    expect(schemaVersion(db)).toBe(0)
    expect(db.prepare("select name from sqlite_schema where name = 'notes'").get()).toBeUndefined()
  } finally { db.close() }
  check(openDatabase(path, initial), 1, [1])
})

it('preserves backup evidence when the database itself is missing or empty', () => {
  const path = join(root, 'saved.db')
  writeFileSync(path + '.backup-keep', 'saved')
  expect(() => openDatabase(path, initial)).toThrow(/missing/)
  expect(existsSync(path)).toBe(false)
  writeFileSync(path, '')
  expect(() => openDatabase(path, initial)).toThrow(/empty/)
  expect(readFileSync(path + '.backup-keep', 'utf8')).toBe('saved')
})

it('replaces a closed database with a verified snapshot, without old WAL sidecars', diskRecovery, () => {
  const path = profile()
  const db = new DatabaseSync(path)
  let backup
  try {
    backup = createVerifiedBackup(db, path)
    db.exec('insert into notes values(2)')
  } finally { db.close() }
  restoreVerifiedBackup(backup)
  expect(sha256File(path)).toBe(backup.hash)
  expect(existsSync(path + '-wal')).toBe(false)
  expect(existsSync(path + '-shm')).toBe(false)
  check(openDatabase(path, initial), 1, [1])
})

it('refuses a restore while the destination has live WAL changes', diskRecovery, () => {
  const path = profile()
  const db = new DatabaseSync(path)
  try {
    const backup = createVerifiedBackup(db, path)
    db.exec('insert into notes values(4)')
    expect(() => restoreVerifiedBackup(backup)).toThrow(/in use/)
    expect(db.prepare('select count(*) as n from notes').get()).toEqual({ n: 2 })
  } finally { db.close() }
  check(openDatabase(path, initial), 1, [1, 4])
})

it('does not create an empty profile or promote an unknown stage when the live file is missing', () => {
  const path = join(root, 'missing.db')
  writeFileSync(path + '.faibots-stage', 'unverified')
  expect(() => openDatabase(path, initial)).toThrow(/missing/)
  expect(existsSync(path)).toBe(false)
  expect(readFileSync(path + '.faibots-stage', 'utf8')).toBe('unverified')
})
