// Opt-in test audio from the Free Spoken Digit Dataset (Jakobovski and contributors, speaker jackson).
// https://github.com/Jakobovski/free-spoken-digit-dataset — CC BY-SA 4.0
// Resampled, joined and padded PCM is also CC BY-SA 4.0 https://creativecommons.org/licenses/by-sa/4.0/
const { createHash } = require('node:crypto')
const { existsSync } = require('node:fs')
const { realpath, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { basename, dirname, isAbsolute, join, relative, resolve } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

const revision = '26eb9aaf76e81b692f806f9140c2d2777410d7a1'
const hashes = [
  'b3739400f793620875bb7849bfd8629dc6b2966ed6bda8276aa14178a612f13a',
  '214bac0c813b584410e3cb8cace2673d256b3fd735810bd516b2bfd0c2298620',
  '5152a17feb7dba43cfabdb4284262004da3038d5c02a6a5282e851b7ad2bb2e2'
]

async function recording(hash, index) {
  const url = 'https://raw.githubusercontent.com/Jakobovski/free-spoken-digit-dataset/' +
    revision + '/recordings/' + (index + 1) + '_jackson_0.wav'
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
      if (response.status !== 200) throw new Error('Spoken digit download failed with HTTP ' + response.status)
      const chunks = []
      let size = 0
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > 8320) throw new Error('Oversized spoken digit')
        chunks.push(chunk)
      }
      const wav = Buffer.concat(chunks)
      if (createHash('sha256').update(wav).digest('hex') !== hash) throw new Error('Spoken digit integrity check failed')

      // These exact WAVs have 44-byte headers and mono 8 kHz signed 16-bit LE samples.
      const result = Buffer.alloc((wav.length - 44) * 2)
      for (let i = 44, j = 0; i < wav.length; i += 2, j += 4) {
        const a = wav.readInt16LE(i)
        const b = wav.readInt16LE(Math.min(i + 2, wav.length - 2))
        result.writeInt16LE(a, j)
        result.writeInt16LE((a + b) >> 1, j + 2)
      }
      return result
    } catch (error) {
      if (attempt === 2) throw error
      await wait(300 * (attempt + 1))
    }
  }
}

async function spokenDigits() {
  const [one, two, three] = await Promise.all(hashes.map(recording))
  const silence = ms => Buffer.alloc(ms * 32) // 16 kHz, two bytes per sample
  return Buffer.concat([silence(100), one, silence(110), two, silence(110), three, silence(400)])
}

async function save(target) {
  if (!target || process.argv.length !== 3) throw new Error('Pass one temporary .pcm or .raw destination')
  const name = basename(target)
  const dir = await realpath(dirname(resolve(target)))
  const roots = [tmpdir()]
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_TEMP) roots.push(process.env.RUNNER_TEMP)
  const dirs = await Promise.all(roots.map(root => realpath(root)))
  const inside = dirs.map(root => relative(root, dir)).some(path => !isAbsolute(path) && !path.startsWith('..'))
  if (!inside || !/^[\w-][\w .-]*\.(pcm|raw)$/i.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)) {
    throw new Error('Choose a .pcm or .raw file in a temporary directory')
  }
  const file = join(dir, name)
  if (existsSync(file)) throw new Error('Destination already exists')
  await writeFile(file, await spokenDigits(), { flag: 'wx', mode: 0o600 })
}

module.exports = { spokenDigits }
if (require.main === module) save(process.argv[2]).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
