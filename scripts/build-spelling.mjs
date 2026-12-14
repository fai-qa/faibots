// Only the build accesses upstream hosts. Ship the data and source for offline use.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkDependencies, cmake, generator } from './windows-cmake.mjs'

const source = fileURLToPath(new URL('../native/spelling/', import.meta.url))
const cache = fileURLToPath(new URL('../node_modules/.cache/faibots-spelling/', import.meta.url))
const runtime = join(cache, 'runtime')
const build = join(cache, 'build')
mkdirSync(runtime, { recursive: true })

async function verifiedFile(name, url, expected) {
  const file = join(runtime, name)
  const matches = bytes => createHash('sha256').update(bytes).digest('hex') === expected
  if (existsSync(file) && matches(readFileSync(file))) return file
  const response = await fetch(url, { signal: AbortSignal.timeout(90_000) })
  if (!response.ok) throw new Error(`Could not fetch ${name} (${response.status})`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (!matches(bytes)) throw new Error(`Unexpected checksum for ${name}`)
  writeFileSync(file, bytes)
  return file
}

const dictionaries = {
  'ar/ar.aff': 'cec30b8621001e49618feb05aec1984c5fcfbf7d2ec309901d5cbf66585217a3',
  'ar/ar.dic': '2a3e5367f61c1583734db9d66734f5603e6be5c2d227cf5c5cd7e4ca586e34fe',
  'ar/AUTHORS.txt': 'bade1d2d0d47dff5956c08732cdb9c02432d9b0b8016a56e27f58b8d7e842462',
  'ar/COPYING.txt': '73480d918cd78d655508e80aa88c022cbd53634524a0f714b5f2519f2cf19124',
  'en/en_US.aff': 'e746c882dd6f303c2c46e7452804b9201115a6942cfeb15f18f8edf774d2e24e',
  'en/en_US.dic': 'f0b1a234bd178bdd01875b2a392a9647f888b8fe879f79c52aae62c2759b3647',
  'ar/README_ar.txt': '5ead684ae5211ccf615686959e24bd21ef6eebbb6195997529fda08b993f615e',
  'en/README_en_US.txt': '168b4c01cb841f766a72f310b065c04d09cff46376c37a81d799593ce751c371'
}
const revision = '79195b017e6d70151337856c59e7d13d311d6630'
await Promise.all(Object.entries(dictionaries).map(([path, checksum]) =>
  verifiedFile(basename(path), `https://raw.githubusercontent.com/LibreOffice/dictionaries/${revision}/${path}`, checksum)
))
const archive = await verifiedFile('hunspell.tar.gz',
  'https://codeload.github.com/hunspell/hunspell/tar.gz/15faca15532b34db3106d50f162e5edc2503d6d6',
  '58eb4c2933c2c4c20952c3022fcbf99c0f1d95eaaeda35ad32ac1706b34194d6')
cmake('-S', source, '-B', build, '-G', generator, '-A', 'x64', '-DHUNSPELL_ARCHIVE:FILEPATH=' + archive)
cmake('--build', build, '--config', 'Release', '--target', 'faibots-spelling', '--parallel', '4')
cmake('--install', build, '--config', 'Release', '--prefix', runtime, '--component', 'spelling')
const exe = join(runtime, 'faibots-spelling.exe')
checkDependencies(build, exe)
const output = execFileSync(exe, [], {
  cwd: runtime, timeout: 15_000, encoding: 'utf8', input: 'e.school\na.مدرسة\ne?speling\na?مدرررسة\n'
}).trim().split(/\r?\n/)
if (output[0] !== '+' || output[1] !== '+' ||
    !output[2]?.split('\t').includes('spelling') || !output[3]?.split('\t').includes('مدرسة')) {
  throw new Error('The spelling runtime must recognize and correct both languages.')
}
