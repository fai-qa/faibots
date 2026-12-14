// Intercept real filesystem operations only in this disposable process.
// The parent kills us synchronously at the selected boundary.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { syncBuiltinESMExports } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { createVerifiedBackup, restoreVerifiedBackup, sha256File } from '../../src/main/store/backup'
import { openDatabase } from '../../src/main/store/db'

const [path, phase] = process.argv.slice(2) as [string, string]
const stage = path + '.faibots-stage'
function stop() {
  fs.writeSync(1, 'ready')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000)
  throw new Error('The parent did not terminate the process')
}

const copy = fs.copyFileSync
const replace = fs.renameSync
const link = fs.linkSync
const exec = DatabaseSync.prototype.exec
let injectFailure = true
fs.copyFileSync = (src, dest, flags) => {
  if (injectFailure && phase === 'full-restore' && String(src).startsWith(path + '.backup-') && dest === stage) {
    fs.writeFileSync(dest, 'partial', { flag: 'wx' })
    throw new Error('ENOSPC')
  }
  if (phase === 'partial-backup' && src === path && dest === stage) {
    fs.writeFileSync(dest, fs.readFileSync(src).subarray(0, 100), { flag: 'wx' })
    stop()
  }
  if (phase === 'partial-restore' && String(src).startsWith(path + '.backup-') && dest === stage) {
    fs.writeFileSync(dest, fs.readFileSync(src).subarray(0, 100), { flag: 'wx' })
    stop()
  }
  copy(src, dest, flags)
}
fs.linkSync = (src, dest) => {
  link(src, dest)
  if (phase === 'backup-linked' && String(dest).startsWith(path + '.backup-')) stop()
}
fs.renameSync = (src, dest) => {
  if (injectFailure && dest === path && phase === 'locked-restore') throw new Error('EBUSY')
  if (dest === path && phase.startsWith('before-')) stop()
  replace(src, dest)
  if (dest === path && phase.startsWith('after-')) stop()
}
DatabaseSync.prototype.exec = function (sql) {
  if (phase === 'mid-upgrade' && sql === 'insert into notes values (3)') {
    // A second connection must still see the original version after the first
    // migration has finished. A commit per migration would expose version 2.
    const reader = new DatabaseSync(stage, { readOnly: true })
    try {
      assert.equal(reader.prepare('pragma user_version').get()?.user_version, 1)
      assert.equal(reader.prepare('select count(*) as n from notes').get()?.n, 1)
    } finally { reader.close() }
    stop()
  }
  return exec.call(this, sql)
}
syncBuiltinESMExports()

if (phase.endsWith('restore')) {
  const db = new DatabaseSync(path)
  const backup = createVerifiedBackup(db, path)
  db.exec('insert into notes values (5)')
  db.close()
  if (phase === 'full-restore' || phase === 'locked-restore') {
    const live = sha256File(path)
    assert.throws(() => restoreVerifiedBackup(backup), phase === 'full-restore' ? /ENOSPC/ : /EBUSY/)
    assert.equal(sha256File(path), live)
    assert.equal(fs.existsSync(stage), false)
    injectFailure = false
    restoreVerifiedBackup(backup)
    assert.equal(sha256File(path), backup.hash)
    process.exit(0)
  }
  restoreVerifiedBackup(backup)
} else if (phase === 'wal') {
  const db = new DatabaseSync(path)
  db.exec('pragma wal_autocheckpoint = 0; insert into notes values (4); begin; insert into notes values (5)')
  stop()
} else {
  openDatabase(path, ['', 'insert into notes values (2)', 'insert into notes values (3)']).close()
}
throw new Error('Missed crash boundary ' + phase)
