import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute, normalize } from 'node:path'
import { CSV_BYTES } from '@shared/dashboard-csv'

const regularFile = 'Choose a regular local CSV file. Shortcuts, linked paths and network locations cannot be refreshed.'
const changedFile = 'The CSV changed while it was being read. Refresh it again.'
const samePath = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b

function validatePath(path: string) {
  if (!isAbsolute(path) || extname(path).toLowerCase() !== '.csv' ||
    (process.platform === 'win32' && (/^[\\/]{2}/.test(path) || path.slice(2).includes(':')))) throw Error(regularFile)
}

/** Persist the canonical name even when Windows returns an 8.3 alias from its file picker. */
export async function selectedCsvPath(path: string) {
  validatePath(path)
  try {
    const canonical = await realpath(path)
    validatePath(canonical)
    if (!samePath(canonical, normalize(path))) {
      let entry = normalize(path)
      while (true) {
        if ((await lstat(entry)).isSymbolicLink()) throw Error(regularFile)
        const parent = dirname(entry)
        if (parent === entry) break
        entry = parent
      }
    }
    return canonical
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code) throw Error('The selected CSV could not be opened. Choose a readable local file.')
    throw err
  }
}

/** A selection authorizes this named local CSV. Refuse redirects and recheck the open file's identity before returning bytes. */
export async function readLocalCsv(path: string) {
  validatePath(path)
  try {
    if (!samePath(await realpath(path), normalize(path))) throw Error(regularFile)
    const named = await lstat(path, { bigint: true })
    if (!named.isFile() || named.nlink !== 1n) throw Error(regularFile)
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    try {
      const before = await file.stat({ bigint: true })
      if (!before.isFile() || before.dev !== named.dev || before.ino !== named.ino || before.nlink !== 1n) throw Error(changedFile)
      if (before.size > BigInt(CSV_BYTES)) throw Error('Choose a CSV file of 1 MiB or less.')
      const buffer = Buffer.allocUnsafe(Number(before.size) + 1)
      let count = 0
      while (count < buffer.length) {
        const { bytesRead } = await file.read(buffer, count, buffer.length - count, count)
        if (!bytesRead) break
        count += bytesRead
      }
      const after = await stat(path, { bigint: true })
      if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs ||
        before.mtimeNs !== after.mtimeNs || before.size !== after.size || BigInt(count) !== before.size ||
        after.nlink !== 1n || !samePath(await realpath(path), normalize(path))) throw Error(changedFile)
      const bytes = buffer.subarray(0, count)
      let text: string
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch { throw Error('Save the CSV in UTF-8 and refresh again.') }
      return { text, digest: createHash('sha256').update(bytes).digest('hex') }
    } finally { await file.close() }
  } catch (error) {
    // OS errors contain the absolute path. Never return it to the renderer or put it in chart history.
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') throw Error('The linked CSV could not be found. Restore it at its original location and refresh again.')
    if (code) throw Error('The CSV could not be read. Check that it is a readable local file and try again.')
    throw error
  }
}
