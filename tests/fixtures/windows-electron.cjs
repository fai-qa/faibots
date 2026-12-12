// Shared by the Windows checks. Only the parent starts Electron. Every normal
// launch must reach its last assertion, even when a profile is reused on restart.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const { existsSync, mkdirSync, writeFileSync } = require('node:fs')
const { homedir } = require('node:os')
const { basename, join, resolve } = require('node:path')

function smokeEnvironment(profile, extra) {
  const home = join(profile, 'home')
  const env = {
    ...extra, HOME: home, USERPROFILE: home, APPDATA: join(home, 'roaming'),
    LOCALAPPDATA: join(home, 'local'), CODEX_HOME: join(home, '.codex'),
    FAIBOTS_SMOKE_RUN: randomUUID()
  }
  // Do not inherit account credentials, renderer overrides or ELECTRON_RUN_AS_NODE.
  for (const key of ['SystemRoot', 'SystemDrive', 'WINDIR', 'COMSPEC', 'PATH', 'PATHEXT', 'TEMP', 'TMP',
    'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS',
    'FAIBOTS_SMOKE_POWERSHELL', 'FAIBOTS_SMOKE_ASAR', 'FAIBOTS_MARKETPLACE_APP_ROOT']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  for (const path of [env.APPDATA, env.LOCALAPPDATA, env.CODEX_HOME]) mkdirSync(path, { recursive: true })
  const config = join(env.CODEX_HOME, 'config.toml')
  if (!existsSync(config)) writeFileSync(config, 'cli_auth_credentials_store = "ephemeral"\ncheck_for_update_on_startup = false\n')
  return env
}

function useProfile(app, profile) {
  assert(process.argv.includes('--user-data-dir=' + profile), 'Disposable profile must be explicit')
  assert.equal(homedir(), join(profile, 'home'), 'Skill discovery must use the disposable home')
  assert.equal(process.env.CODEX_HOME, join(profile, 'home', '.codex'))
  app.setPath('userData', profile)
}

function finishSmoke(app, immediate = false) {
  writeFileSync(join(app.getPath('userData'), process.env.FAIBOTS_SMOKE_RUN + '.passed'), '')
  if (immediate) app.exit(0)
  else app.quit()
}

async function runElectron(script, profile, args, { timeout, stage = 'main', env, interrupt } = {}) {
  const bin = process.env.FAIBOTS_SMOKE_ELECTRON || resolve(__dirname, '../../node_modules/electron/dist/electron.exe')
  assert(existsSync(bin), 'Set FAIBOTS_SMOKE_ELECTRON to the locked Electron executable.')
  const childEnv = smokeEnvironment(profile, env)
  const label = basename(script) + ' (' + stage + ')'
  const start = performance.now()
  console.log(`Starting ${label} with ${timeout}ms limit in ${profile}`)
  const child = spawn(bin, [script, '--user-data-dir=' + profile, ...args], {
    env: childEnv, stdio: 'inherit', timeout, windowsHide: true
  })
  const { code, signal } = await new Promise((done, fail) => {
    child.once('error', fail)
    child.once('close', (code, signal) => done({ code, signal }))
    interrupt?.(child)
  })
  const result = `${label} ended after ${Math.round(performance.now() - start)}ms (${signal ?? code})`
  console.log(result)
  // The delegation test deliberately kills its first process and checks the
  // exact point of interruption and durable effects in the parent.
  if (interrupt) {
    assert.notEqual(code, 0, result + ' without the planned crash')
    return
  }
  assert.equal(code, 0, result)
  assert(existsSync(join(profile, childEnv.FAIBOTS_SMOKE_RUN + '.passed')), result + ' before completing its checks')
}

module.exports = { useProfile, finishSmoke, runElectron }
