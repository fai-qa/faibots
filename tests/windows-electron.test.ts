import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const launcher = require.resolve('./fixtures/windows-electron.cjs')
const { runElectron } = require(launcher)

it('isolates desktop launches and requires fresh proof even when a restart exits cleanly', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'faibots-launch-'))
  const script = join(profile, 'probe.cjs')
  const run = (mode: string) => runElectron(script, profile, [profile, mode], { timeout: 5000, stage: mode })
  try {
    vi.stubEnv('FAIBOTS_SMOKE_ELECTRON', process.execPath)
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
    vi.stubEnv('ELECTRON_RENDERER_URL', 'override')
    vi.stubEnv('CODEX_HOME', 'outside')
    vi.stubEnv('RUNNER_TRACKING_ID', 'test-runner')
    vi.stubEnv('GITHUB_TOKEN', 'fixture-secret')
    writeFileSync(script, `
      const { useProfile, finishSmoke } = require(${JSON.stringify(launcher)})
      const assert = require('node:assert/strict')
      const [profile, mode] = process.argv.slice(-2)
      const app = { setPath: (_, path) => assert.equal(path, profile), getPath: () => profile, quit() {} }
      useProfile(app, profile)
      assert.equal(process.env.ELECTRON_RUN_AS_NODE, undefined)
      assert.equal(process.env.ELECTRON_RENDERER_URL, undefined)
      assert.equal(process.env.RUNNER_TRACKING_ID, 'test-runner')
      assert.equal(process.env.GITHUB_TOKEN, undefined)
      if (mode !== 'early') finishSmoke(app)
      if (mode === 'failed') process.exitCode = 1
    `)
    await run('complete')
    await expect(run('early')).rejects.toThrow(/before completing/)
    await expect(run('failed')).rejects.toThrow(/failed.*ended/)
  } finally {
    vi.unstubAllEnvs()
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
  }
}, 20_000)

it.runIf(process.platform === 'win32')('stops a timed-out launch and its helper even in a crash rehearsal', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'faibots-timeout-'))
  const script = join(profile, 'stalled.cjs')
  const pidFile = join(profile, 'helper.pid')
  try {
    vi.stubEnv('FAIBOTS_SMOKE_ELECTRON', process.execPath)
    writeFileSync(script, `
      const helper = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'],
        { windowsHide: true, stdio: 'ignore' })
      require('node:fs').writeFileSync(process.argv.at(-1), String(helper.pid))
    `)
    // Only advance the deadline once the real helper exists, even on a busy runner.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const launch = runElectron(script, profile, [pidFile], { timeout: 30_000, interrupt() {} })
    const pid = await vi.waitFor(() => {
      const value = Number(readFileSync(pidFile, 'utf8'))
      expect(value).toBeGreaterThan(0)
      return value
    }, { timeout: 10_000 })
    vi.advanceTimersByTime(30_000)
    await expect(launch).rejects.toThrow(/timed out/)
    vi.useRealTimers()
    await expect.poll(() => {
      try { process.kill(pid, 0); return 'running' }
      catch (error) { return (error as NodeJS.ErrnoException).code }
    }).toBe('ESRCH')
  } finally {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
  }
}, 20_000)
