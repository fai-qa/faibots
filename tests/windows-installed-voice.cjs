// Hosted mode runs inside the guarded installer lifecycle. For a device-free
// development check pass --dev and a temporary, already downloaded ggml-base.bin.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat } = require('node:fs/promises')
const { registerHooks } = require('node:module')
const { tmpdir, userInfo } = require('node:os')
const { isAbsolute, join, relative, resolve } = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')
const { spokenDigits } = require('./fixtures/windows-voice-input.cjs')

const root = resolve(__dirname, '..')
const built = join(root, 'node_modules', '.cache', 'faibots-whisper', 'runtime')
const baseline = 'faibots-whisper.exe', optimized = 'faibots-whisper-avx2.exe'
const license = 'LICENSE-whisper.txt'

async function checkRuntime(dir) {
  const files = [baseline, optimized, license]
  assert.deepEqual((await readdir(dir)).sort(), files.sort())
  for (const file of files) {
    const bytes = await readFile(join(dir, file))
    assert(bytes.length && bytes.equals(await readFile(join(built, file))), 'Mismatched voice runtime file ' + file)
    if (file === license) {
      for (const text of ['The ggml authors', 'Jeffrey Quesnelle', 'Bowen Peng', 'Niels Lohmann', 'Permission is hereby granted']) {
        assert(bytes.includes(text), 'Incomplete voice license')
      }
    }
  }
}

async function prepareModel(temp, devModel) {
  // Run the production downloader and verifier directly with Node 24. Only
  // resolve the app's shared TypeScript alias, without launching Electron.
  const hooks = registerHooks({ resolve(name, context, next) {
    return name === '@shared/voice'
      ? { url: pathToFileURL(join(root, 'src/shared/voice.ts')).href, shortCircuit: true }
      : next(name, context)
  } })
  const { VoiceModels } = await import('../src/main/voice/models.ts').finally(() => hooks.deregister())
  const models = new VoiceModels(temp)
  if (devModel) {
    const source = await realpath(devModel)
    const path = relative(await realpath(tmpdir()), source)
    assert(!isAbsolute(path) && !path.startsWith('..'), 'Development models must be in a temporary directory')
    const { MODEL_BYTES } = await import('../src/shared/voice.ts')
    assert.equal((await stat(source)).size, MODEL_BYTES.fast)
    const directory = join(temp, 'voice-models')
    await mkdir(directory)
    await copyFile(source, join(directory, 'ggml-base.bin'))
  } else {
    for (let attempt = 0; ; attempt++) {
      try {
        await models.download('fast', AbortSignal.timeout(120_000), () => {})
        break
      } catch (error) {
        if (attempt === 2 || !['cancelled', 'network', 'timeout'].includes(error.code)) throw error
        await wait(1000 * (attempt + 1))
      }
    }
  }
  return { model: await models.readyPath('fast', AbortSignal.timeout(30_000)), VoiceModels }
}

// Hosted installer check only. The runner may expose its own temporary volume
// over loopback. Read only the model we just created, never create a share.
async function loopbackModel(profile, VoiceModels) {
  assert.match(profile, /^[a-z]:\\/i)
  const unc = '\\\\127.0.0.1\\' + profile[0] + '$' + profile.slice(2)
  try {
    await stat(join(unc, 'voice-models', 'ggml-base.bin'))
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM', 'ENETUNREACH', 'EHOSTUNREACH', 'ETIMEDOUT', 'UNKNOWN'].includes(error.code)) {
      return { status: 'unavailable: ' + error.code }
    }
    throw error
  }
  // Once accessible, require both normal integrity verification and recognition.
  return { status: 'verified', model: await new VoiceModels(unc).readyPath('fast', AbortSignal.timeout(30_000)) }
}

async function main() {
  const [mode, arg] = process.argv.slice(2)
  assert(process.platform === 'win32' && process.arch === 'x64' && process.argv.length === 4)
  const installed = mode === '--installed'
  if (installed) {
    assert(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
      userInfo().username.toLowerCase() === 'runneradmin', 'Installed check requires a disposable hosted runner')
    assert.equal(resolve(arg).toLowerCase(), join(process.env.LOCALAPPDATA, 'Programs', 'faibots').toLowerCase())
  } else assert.equal(mode, '--dev')
  const dir = installed ? join(arg, 'resources', 'voice') : built
  await checkRuntime(dir)
  const temp = await mkdtemp(join(tmpdir(), 'faibots صوت '))
  try {
    // Redirected profiles can easily exceed the traditional 260-character limit.
    const profile = join(temp, ...Array(3).fill('voice profile '.repeat(6) + 'صوت'))
    await mkdir(profile, { recursive: true })
    const { model, VoiceModels } = await prepareModel(profile, installed ? undefined : arg)
    assert(model.length > 260)
    const loopback = installed ? await loopbackModel(profile, VoiceModels) : { status: 'local only' }
    const pcm = await spokenDigits()
    // All downloads are finished. The child sees no PATH, account settings,
    // application profile or provider credentials. Audio travels over stdin.
    function run(file, args, input) {
      const result = spawnSync(join(dir, file), args, {
        cwd: temp, windowsHide: true, input, timeout: input ? 120_000 : 5000, encoding: 'utf8',
        env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, PATH: '' }
      })
      if (result.error) throw result.error
      assert.equal(result.status, 0, file + ' exited with ' + result.status)
      assert.equal(result.stderr, '')
      return JSON.parse(result.stdout)
    }
    const { avx2 } = run(baseline, ['--cpu'])
    assert.equal(typeof avx2, 'boolean')
    function checkDigits(file, path) {
      const { text, confidence } = run(file, [path, 'en'], pcm)
      assert.match(text.toLowerCase().replace(/[\s\p{P}]/gu, ''), /^(one|1)(two|2)(three|3)$/)
      assert(Number.isFinite(confidence) && confidence > 0 && confidence <= 1)
    }
    checkDigits(baseline, model)
    if (avx2) checkDigits(optimized, model)
    if (loopback.model) checkDigits(avx2 ? optimized : baseline, loopback.model)
    console.log(JSON.stringify({ installed, baseline: true, avx2, notices: true, unc: loopback.status, recognizedDigits: '123' }))
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
