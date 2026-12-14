import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import { MIGRATIONS } from './schema'
import { createVerifiedBackup, prepareDatabasePath, restoreVerifiedBackup } from './backup'

export type Db = DatabaseSync
export type Row = Record<string, SQLOutputValue>

/** Open SQLite and let it recover committed WAL entries before checking the version. */
function connect(path: string): Db {
  const db = new DatabaseSync(path)
  try {
    // Opening a second process can contend while enabling WAL, before migration.
    db.exec('pragma busy_timeout = 5000')
    if (path !== ':memory:') db.exec('pragma journal_mode = wal')
    // Production keeps SQLite's default synchronous=FULL. The pragma runs only inside Vitest,
    // and only when the test setup asks for OFF or NORMAL. A packaged build never sets VITEST.
    const testSynchronous = process.env.VITEST ? process.env.FAIBOTS_TEST_SQLITE_SYNCHRONOUS : undefined
    if (path !== ':memory:' && (testSynchronous === 'OFF' || testSynchronous === 'NORMAL')) {
      db.exec(`pragma synchronous = ${testSynchronous}`)
    }
    db.exec('pragma foreign_keys = on')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

/** Never run upgrade SQL against a populated live database. Before publication
 * a crash leaves the old version authoritative. After it, startup opens the new one. */
export function openDatabase(path: string, migrations: string[] = MIGRATIONS): Db {
  const existing = path !== ':memory:' && prepareDatabasePath(path)
  const db = connect(path)
  try {
    if (!existing) {
      transaction(db, () => migrate(db, migrations))
      return db
    }
    if (schemaVersion(db) >= migrations.length) {
      migrate(db, migrations)
      return db
    }
    const backup = createVerifiedBackup(db, path)
    db.close()
    // Commit the entire staged upgrade once. Per-version savepoints still
    // isolate SQL errors, without a durable disk flush for every old version.
    restoreVerifiedBackup(backup, staged => transaction(staged, () => {
      migrate(staged, migrations)
      if (schemaVersion(staged) !== migrations.length) throw new Error('Database upgrade did not complete.')
    }))
    return connect(path)
  } catch (error) {
    if (db.isOpen) db.close()
    throw error
  }
}

export function schemaVersion(db: Db): number {
  const row = db.prepare('pragma user_version').get() as { user_version: number }
  return row.user_version
}

export function migrate(db: Db, migrations: string[] = MIGRATIONS): void {
  const current = schemaVersion(db)
  if (current > migrations.length) {
    throw new Error(`Database schema v${current} is newer than this app (v${migrations.length}). Update faibots.`)
  }
  for (let v = current; v < migrations.length; v++) {
    transaction(db, () => {
      db.exec(migrations[v]!)
      db.exec(`pragma user_version = ${v + 1}`)
    })
  }
}

let savepointCounter = 0

/** Run fn atomically. Nests safely (savepoints), so repos can call each other inside one. */
export function transaction<T>(db: Db, fn: () => T): T {
  const name = `sp${++savepointCounter}`
  db.exec(`savepoint ${name}`)
  try {
    const result = fn()
    db.exec(`release ${name}`)
    return result
  } catch (err) {
    // SQLITE_FULL and some I/O errors roll back the entire transaction.
    // Do not hide the original error behind a missing savepoint.
    if (db.isTransaction) {
      db.exec(`rollback to ${name}`)
      db.exec(`release ${name}`)
    }
    throw err
  }
}

export function parseJson<T>(value: SQLOutputValue | undefined, fallback: T): T {
  if (typeof value !== 'string' || value === '') return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

/** JSON for a nullable column: undefined/null become SQL null. */
export function jsonOrNull(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value)
}

/** Drop keys whose value is undefined, so `{ ...current, ...patch }` never blanks a field. */
export function defined<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>
}

export const str =(v: SQLOutputValue | undefined): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
export const num = (v: SQLOutputValue | undefined): number => (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : 0)
export const bool = (v: SQLOutputValue | undefined): boolean => num(v) !== 0
export const optStr = (v: SQLOutputValue | undefined): string | undefined => (typeof v === 'string' ? v : undefined)
