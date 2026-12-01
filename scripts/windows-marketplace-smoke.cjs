// Real Electron window/IPC, synthetic protocol events, and a disposable profile.
// Does not register a protocol, change sign-in settings, or use a model provider.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash } = require('node:crypto')
const { mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { release, tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')

const sourceRoot = resolve(__dirname, '..')
// A packaged ASAR can be exercised by the same external Electron harness.
const appRoot = process.env.FAIBOTS_MARKETPLACE_APP_ROOT || sourceRoot
const catalog = JSON.parse(readFileSync(join(sourceRoot, 'src/shared/marketplace-catalog.json'), 'utf8'))
const entry = catalog.entries.find(item => item.id === 'research-brief')
assert(entry, 'The original research recipe must be in the bundled catalog')
assert.equal(createHash('sha256').update(JSON.stringify(entry.recipe)).digest('hex'), entry.sha256)
const protocolUrl = `faibots://marketplace/import?id=${entry.id}&version=${entry.version}&sha256=${entry.sha256}`
const checks = []
function passed(name) { checks.push(name); console.log(`PASS ${name}`) }

async function until(check, description) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await delay(50)
  }
  assert.fail(`Timed out waiting for ${description}`)
}

async function checkDesktop(window, app, mode, profile, diagnostics) {
  const evaluate = expression => window.webContents.executeJavaScript(expression)
  const invoke = (channel, args) => evaluate(`window.faibots.invoke(${JSON.stringify(channel)}, ${JSON.stringify(args)})`)
  const dialogText = () => evaluate("document.querySelector('[role=dialog]')?.innerText || ''")
  const waitDialog = text => until(async () => (await dialogText()).includes(text), text)
  const waitEmpty = () => until(async () => (await invoke('marketplace:pending')) === null, 'an empty marketplace queue')
  const click = async label => {
    const selector = `[...document.querySelectorAll('[role=dialog] button')].find(button => button.textContent.trim() === ${JSON.stringify(label)} && !button.disabled)`
    await until(() => evaluate(`Boolean(${selector})`), `enabled ${label} button`)
    await evaluate(`${selector}.click()`)
  }
  const emit = (url, secondInstance = false) => {
    if (secondInstance) app.emit('second-instance', {}, [process.execPath, '--unrelated-argument', url], sourceRoot)
    else {
      let prevented = false
      app.emit('open-url', { preventDefault() { prevented = true } }, url)
      assert(prevented, 'The open-url handler must prevent default navigation')
    }
  }
  const assertStored = async expected => {
    const bots = await invoke('bots:list')
    assert.equal(bots.length, expected.count)
    const bot = bots.find(item => item.id === expected.botId)
    assert(bot && !bot.isPrimary)
    assert.equal(bot.name, entry.recipe.profile.name)
    assert.equal(bot.soul, entry.recipe.soul)
    assert.deepEqual(bot.mcpServerIds, [])
    assert.deepEqual(bot.toolPermissions, {})
    const skills = (await invoke('skills:list', { botId: bot.id })).filter(skill => skill.ownerBotId === bot.id)
    assert.equal(skills.length, entry.recipe.skills.length)
    for (const expectedSkill of entry.recipe.skills) {
      const skill = skills.find(item => item.name === expectedSkill.name)
      assert(skill, `Missing imported skill ${expectedSkill.name}`)
      const full = await invoke('skills:get', { id: skill.id })
      // SKILL.md persistence uses one terminal newline for the Markdown body.
      assert.equal(full.body, expectedSkill.content.trimEnd() + '\n')
    }
    assert.deepEqual(await invoke('providers:list'), expected.providers)
    assert.deepEqual(await invoke('routines:list', { botId: bot.id }), [])
  }

  assert.equal((await invoke('app:info')).platform, 'win32')
  assert.equal(app.getPath('userData'), profile)
  const proofPath = join(profile, 'marketplace-proof.json')
  if (mode === 'reopen') {
    const proof = JSON.parse(readFileSync(proofPath, 'utf8'))
    await assertStored(proof)
    await waitEmpty()
    passed('reopen preserves the same bot and original skill contents without reimport')
    emit(protocolUrl, true)
    await waitDialog('Review marketplace recipe')
    assert.equal((await invoke('bots:list')).length, proof.count)
    await click('Cancel')
    await waitEmpty()
    await assertStored(proof)
    passed('warm second-instance after restart still requires review and can be cancelled')
    return
  }

  await waitDialog('Review marketplace recipe')
  const initialBots = await invoke('bots:list'), providers = await invoke('providers:list')
  assert.equal(initialBots.filter(bot => bot.isPrimary).length, 1)
  assert(!initialBots.some(bot => bot.name === entry.recipe.profile.name))
  assert.equal(diagnostics.beforeReadyDeliveries, 2)
  const first = await invoke('marketplace:pending')
  assert.equal(first.kind, 'recipe')
  assert.equal(first.entry.sha256, entry.sha256)
  assert.deepEqual(first.preview.recipe, entry.recipe)
  assert.equal(await evaluate("document.querySelectorAll('[role=dialog]').length"), 1)
  passed('cold argv plus pre-renderer open-url and second-instance duplicates produce one review and no bot')

  await click('Cancel')
  await waitEmpty()
  assert.equal((await invoke('bots:list')).length, initialBots.length)
  await assert.rejects(invoke('marketplace:import', { token: first.token }), /Review this marketplace recipe/)
  passed('cancelling preview creates nothing and invalidates the cancelled token')

  emit(protocolUrl, true)
  emit(protocolUrl)
  await waitDialog('Review marketplace recipe')
  const retry = await invoke('marketplace:pending')
  assert.equal(retry.kind, 'recipe')
  assert.notEqual(retry.token, first.token)
  await invoke('marketplace:dismiss', { token: first.token })
  assert.equal((await invoke('marketplace:pending')).token, retry.token)
  assert.equal((await invoke('bots:list')).length, initialBots.length)
  passed('warm duplicate delivery opens a fresh review; stale cancellation cannot dismiss it')

  await assert.rejects(invoke('marketplace:import', { token: retry.token, options: { permissionOverrides: { 'not-in-recipe': 'ask' } } }), /Only recipe tool permissions/)
  assert.equal((await invoke('marketplace:pending')).token, retry.token)
  assert.equal((await invoke('bots:list')).length, initialBots.length)
  passed('failed import validation leaves the review retryable without partial bot creation')

  // Use the actual button, then duplicate the same IPC request to test both guards.
  const results = await evaluate(`(async () => {
    const button = [...document.querySelectorAll('[role=dialog] button')].find(node => node.textContent.trim() === 'Create bot from recipe')
    if (!button || button.disabled) throw new Error('The import button is unavailable')
    button.click(); button.click()
    return await Promise.all([
      window.faibots.invoke('marketplace:import', { token: ${JSON.stringify(retry.token)} }),
      window.faibots.invoke('marketplace:import', { token: ${JSON.stringify(retry.token)} })
    ])
  })()`)
  assert.equal(results[0].id, results[1].id)
  await waitEmpty()
  const proof = { count: initialBots.length + 1, botId: results[0].id, providers, recipeId: entry.id, recipeSha256: entry.sha256 }
  await assertStored(proof)
  assert.equal((await invoke('marketplace:import', { token: retry.token })).id, proof.botId)
  await assertStored(proof)
  passed('explicit UI import, double click and duplicate IPC create exactly one bot with matching skills')

  const invalid = [
    protocolUrl.replace(entry.sha256, '0'.repeat(64)),
    protocolUrl + '&url=https://example.invalid/recipe.json',
    protocolUrl.replace('id=research-brief', 'id=%72esearch-brief')
  ]
  for (const url of invalid) {
    emit(url)
    await waitDialog('Could not open marketplace recipe')
    const rejected = await invoke('marketplace:pending')
    assert.equal(rejected.kind, 'error')
    await assert.rejects(invoke('marketplace:import', { token: rejected.token }), /Review this marketplace recipe/)
    await click('Close')
    await waitEmpty()
    await assertStored(proof)
  }
  passed('mismatched digest, arbitrary URL parameter and encoded identity cannot import')
  writeFileSync(proofPath, JSON.stringify(proof, null, 2))
}

function runDesktop() {
  const { app, ipcMain } = require('electron')
  const mode = process.env.FAIBOTS_MARKETPLACE_SMOKE_MODE
  const profile = process.env.FAIBOTS_MARKETPLACE_SMOKE_PROFILE
  const output = process.env.FAIBOTS_MARKETPLACE_SMOKE_OUTPUT
  assert(['cold', 'reopen'].includes(mode) && profile && output, 'Use this script through its Node runner')
  assert(process.argv.includes(`--user-data-dir=${profile}`), 'An explicit disposable profile is required')
  app.setPath('userData', profile)
  delete process.env.ELECTRON_RENDERER_URL
  const diagnostics = { pendingCalls: 0, beforeReadyDeliveries: 0, registryAttempts: 0, signInSettingsIntercepted: 0 }
  app.setAsDefaultProtocolClient = () => { diagnostics.registryAttempts++; throw new Error('Smoke test forbids protocol registration') }
  app.setLoginItemSettings = () => { diagnostics.signInSettingsIntercepted++ }
  const register = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => register(channel, channel === 'marketplace:pending'
    ? (...args) => { diagnostics.pendingCalls++; return listener(...args) } : listener)
  let started = false
  app.once('browser-window-created', (_event, window) => {
    window.on('show', () => window.hide())
    if (mode === 'cold') queueMicrotask(() => {
      try {
        assert.equal(diagnostics.pendingCalls, 0, 'Duplicate deliveries must precede renderer readiness')
        let prevented = false
        app.emit('open-url', { preventDefault() { prevented = true } }, protocolUrl)
        assert(prevented)
        app.emit('second-instance', {}, [process.execPath, protocolUrl], sourceRoot)
        diagnostics.beforeReadyDeliveries = 2
      } catch (error) { console.error(error); app.exit(1) }
    })
    window.webContents.once('did-finish-load', async () => {
      if (started) return
      started = true
      try {
        await checkDesktop(window, app, mode, profile, diagnostics)
        assert.equal(diagnostics.registryAttempts, 0)
        passed('no protocol registration or provider activation')
        writeFileSync(join(output, `${mode}.json`), JSON.stringify({ mode, windows: release(), electron: process.versions.electron,
          recipeSha256: entry.sha256,
          testedMainSha256: createHash('sha256').update(readFileSync(join(appRoot, 'out/main/index.js'))).digest('hex'),
          testedAppRoot: appRoot,
          profile, checks, diagnostics,
          limitations: ['Protocol events are synthetic; browser-to-installed-app OS dispatch is not exercised.', 'No installer, registry association, provider, or existing user profile was used.'] }, null, 2))
        app.quit()
      } catch (error) {
        console.error(error)
        writeFileSync(join(output, `${mode}-failure.json`), JSON.stringify({ mode, checks, diagnostics, error: error.stack || String(error) }, null, 2))
        app.exit(1)
      }
    })
  })
  import(pathToFileURL(join(appRoot, 'out/main/index.js')).href).catch(error => { console.error(error); app.exit(1) })
}

async function runSmoke() {
  assert.equal(process.platform, 'win32', 'This smoke check needs Windows')
  const electron = process.env.FAIBOTS_SMOKE_ELECTRON || require('electron')
  const outputRoot = process.env.FAIBOTS_MARKETPLACE_REPORT_DIR || tmpdir()
  mkdirSync(outputRoot, { recursive: true })
  const output = mkdtempSync(join(outputRoot, 'windows-smoke-'))
  const profile = join(output, 'profile')
  mkdirSync(profile)
  console.log(`Marketplace smoke evidence: ${output}`)
  for (const mode of ['cold', 'reopen']) {
    const args = [__filename, `--user-data-dir=${profile}`, ...(mode === 'cold' ? [protocolUrl] : [])]
    const env = { ...process.env, FAIBOTS_MARKETPLACE_SMOKE_MODE: mode, FAIBOTS_MARKETPLACE_SMOKE_PROFILE: profile,
      FAIBOTS_MARKETPLACE_SMOKE_OUTPUT: output, FAIBOTS_SMOKE_ELECTRON: electron }
    delete env.ELECTRON_RUN_AS_NODE
    const exitCode = await new Promise((done, fail) => {
      const child = spawn(electron, args, { env, stdio: 'inherit', windowsHide: true, timeout: 60_000 })
      child.once('error', fail)
      child.once('close', done)
    })
    assert.equal(exitCode, 0, `Electron did not complete ${mode}; see ${output}`)
  }
  console.log(`Marketplace smoke passed; evidence: ${output}`)
}

if (process.versions.electron) runDesktop()
else runSmoke().catch(error => { console.error(error); process.exitCode = 1 })
