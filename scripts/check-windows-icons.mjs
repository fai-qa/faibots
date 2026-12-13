/** Verify the actual Windows shell icon group in both distributed executables. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { NtExecutable, NtExecutableResource } from 'pe-library'

const reference = readFileSync(new URL('../build/icon.ico', import.meta.url))
const count = reference.readUInt16LE(4)
const executables = process.argv.slice(2)
assert(executables.length, 'Pass the application and installer paths.')

for (const path of executables) {
  const binary = NtExecutable.from(readFileSync(path), { ignoreCert: true })
  const { entries } = NtExecutableResource.from(binary)
  const groups = entries.filter(entry => entry.type === 14)
  assert(groups.length, 'Missing Windows icon group in ' + basename(path))
  const group = Buffer.from(groups[0].bin)
  assert.equal(group.readUInt16LE(4), count, 'Missing icon sizes in ' + basename(path))
  for (let index = 0; index < count; index++) {
    const source = 6 + 16 * index
    const start = reference.readUInt32LE(source + 12)
    const end = start + reference.readUInt32LE(source + 8)
    const id = group.readUInt16LE(6 + 14 * index + 12)
    const embedded = entries.find(entry => entry.type === 3 && entry.id === id && entry.lang === groups[0].lang)
    assert(embedded && reference.subarray(start, end).equals(Buffer.from(embedded.bin)),
      'Incorrect ' + (reference[source] || 256) + 'px shell artwork in ' + basename(path))
  }
  console.log(basename(path) + ' embeds all ' + count + ' fai character sizes.')
}
