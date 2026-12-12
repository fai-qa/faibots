import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
    writeFileSync(script, `
      const { useProfile, finishSmoke } = require(${JSON.stringify(launcher)})
      const assert = require('node:assert/strict')
      const [profile, mode] = process.argv.slice(-2)
      const app = { setPath: (_, path) => assert.equal(path, profile), getPath: () => profile, quit() {} }
      useProfile(app, profile)
      assert.equal(process.env.ELECTRON_RUN_AS_NODE, undefined)
      assert.equal(process.env.ELECTRON_RENDERER_URL, undefined)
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
