// Device-free checks for the actual native executables after each Windows build.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function checkRuntime(runtime, upstream) {
  const notice = readFileSync(join(runtime, 'LICENSE-whisper.txt'), 'utf8')
  assert.equal(notice, readFileSync(new URL('./LICENSE-whisper.txt', import.meta.url), 'utf8'))
  assert.ok(notice.includes(readFileSync(join(upstream, 'LICENSE'), 'utf8').trim()))
  assert.ok(notice.includes('Copyright (c) 2022 OpenAI'))
  assert.ok(notice.includes('Niels Lohmann'))
  assert.ok(notice.includes('Apache License'))
  const baseline = join(runtime, 'faibots-whisper.exe')
  const run = (exe, args, input) => {
    const result = spawnSync(exe, args, { windowsHide: true, timeout: 5000, encoding: 'utf8', input })
    if (result.error) throw result.error
    assert.equal(result.stderr, '')
    return result
  }
  const probe = run(baseline, ['--cpu'])
  assert.equal(probe.status, 0)
  const { avx2 } = JSON.parse(probe.stdout)
  assert.equal(typeof avx2, 'boolean')
  const executables = [baseline]
  if (avx2) executables.push(join(runtime, 'faibots-whisper-avx2.exe'))
  for (const exe of executables) {
    // Path validation happens before the silence gate and model I/O after it.
    // No model, network share, device or server is opened by these tests.
    const checkPath = path => run(exe, [path, 'auto'], Buffer.alloc(8000))
    for (const path of [
      'C:\\Profiles\\صوت تجريبي\\ggml-base.bin',
      'd:/Users/رسائل/voice-models/ggml-small.bin',
      '\\\\files.invalid\\Profiles$\\صوت تجريبي\\voice-models\\ggml-base.bin',
      '\\\\files.invalid\\User Profiles\\ggml-small.bin',
      '\\\\files.example.invalid.\\profiles\\Compton\\ggml-base.bin',
      '//files.invalid/profiles/person/voice-models/ggml-base.bin',
      '\\\\files.invalid\\profiles\\' + 'folder name\\'.repeat(25) + 'ggml-small.bin'
    ]) {
      const result = checkPath(path)
      assert.equal(result.status, 0, path)
      assert.deepEqual(JSON.parse(result.stdout), { text: '', confidence: 0 })
    }
    for (const path of [
      'profile\\voice-models\\ggml-base.bin', 'C:ggml-base.bin', '\\ggml-base.bin', '/ggml-base.bin',
      '\\\\files.invalid', '\\\\files.invalid\\share.bin', '\\\\files.invalid\\\\ggml-base.bin',
      '\\\\\\files.invalid\\share\\ggml-base.bin', '\\\\files.invalid\\share\\..\\ggml-base.bin',
      '\\\\files.invalid\\share\\model.bin:stream.bin', '\\\\files.invalid\\share\\file.exe',
      '\\\\.\\pipe\\ggml-base.bin', '\\\\?\\GLOBALROOT\\Device\\ggml-base.bin',
      '\\\\?\\UNC\\files.invalid\\share\\ggml-base.bin', '\\\\?\\C:\\ggml-base.bin',
      '//./pipe/ggml-base.bin', '\\\\files.invalid\\pipe\\ggml-base.bin',
      '\\\\files.invalid\\MAILSLOT\\ggml-base.bin', '\\\\files.invalid\\IPC$\\ggml-base.bin',
      'C:\\NUL.bin', 'C:\\COM1.bin', 'C:\\lpt².bin', 'C:\\model.bin:stream.bin'
    ]) {
      const result = checkPath(path)
      assert.equal(result.status, 1, path)
      assert.equal(result.stdout, '')
    }
    const model = join(runtime, 'صوت تجريبي', 'missing.bin')
    const args = [model, 'auto']
    const silent = run(exe, args, Buffer.alloc(960000))
    assert.equal(silent.status, 0)
    assert.deepEqual(JSON.parse(silent.stdout), { text: '', confidence: 0 })
    for (const bytes of [0, 7998, 32001, 960002]) {
      assert.equal(run(exe, args, Buffer.alloc(bytes)).status, 1)
    }
    const steady = run(exe, args, Buffer.alloc(8000, 100))
    assert.equal(steady.status, 0)
    assert.deepEqual(JSON.parse(steady.stdout), { text: '', confidence: 0 })
    assert.equal(run(exe, [model, 'invalid'], Buffer.alloc(32000)).status, 1)
  }
  console.log('Verified Windows voice runtime and notices. AVX2 available:', avx2)
}
