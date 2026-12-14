// Real Electron window/IPC, synthetic protocol events, and a disposable profile.
// No protocol registration or real provider. A loopback fixture checks routine execution.
const assert = require('node:assert/strict')
const { useProfile, finishSmoke, runElectron } = require('../tests/fixtures/windows-electron.cjs')
const { createHash } = require('node:crypto')
const { createServer } = require('node:http')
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
const routineEntry = catalog.entries.find(item => item.id === 'inbox-signal')
const calendarEntry = catalog.entries.find(item => item.id === 'competitor-change-watch')
assert(entry, 'The original research recipe must be in the bundled catalog')
assert.equal(createHash('sha256').update(JSON.stringify(entry.recipe)).digest('hex'), entry.sha256)
const protocolUrl = `faibots://marketplace/import?id=${entry.id}&version=${entry.version}&sha256=${entry.sha256}`
const checks = []
const fixtureModel = 'marketplace-routine-fixture'
const fixtureReply = 'Fixture: review 2 fictional messages, keep drafts local, and report remaining follow-ups.'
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

async function reviewedCopy(invoke, recipe, original) {
  const count = (await invoke('bots:list')).length
  await assert.rejects(invoke('bots:import-recipe', { recipe, options: { includeRoutines: true } }), /separate copy/)
  assert.equal((await invoke('bots:list')).length, count)
  const { duplicates } = await invoke('bots:preview-recipe', { recipe })
  assert.deepEqual(duplicates.matches.map(match => match.botId), [original.id])
  assert(duplicates.matches[0].installedVersion)
  const copy = await invoke('bots:import-recipe', { recipe, options: { copyReview: duplicates.review, includeRoutines: true } })
  assert.notEqual(copy.id, original.id)
  assert.equal((await invoke('bots:list')).length, count + 1)
  assert.deepEqual(await invoke('routines:list', { botId: original.id }), [])
  return copy
}

async function checkCalendarRecipe(invoke) {
  assert.equal(calendarEntry?.recipe.version, 2)
  const recipe = calendarEntry.recipe
  const monthly = recipe.routines.find(item => item.name === 'Monthly market shifts')
  const expected = { kind: 'monthly', time: '10:00', dayOfMonth: 1, months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }
  assert.deepEqual(monthly?.schedule, expected)
  const preview = await invoke('bots:preview-recipe', { recipe })
  assert.deepEqual(preview.recipe.routines, recipe.routines)
  const skipped = await invoke('bots:import-recipe', { recipe })
  assert.deepEqual(await invoke('routines:list', { botId: skipped.id }), [])
  const bot = await reviewedCopy(invoke, recipe, skipped)
  const saved = (await invoke('routines:list', { botId: bot.id })).find(item => item.name === monthly.name)
  assert.deepEqual(saved?.schedule, expected)
  assert.equal(saved.enabled, false)
  assert.equal(saved.webhookEnabled, false)
  assert.equal(saved.nextRunAt, undefined)
  const plain = await invoke('bots:export-recipe', { id: bot.id })
  assert.equal(plain.version, 1)
  const exported = await invoke('bots:export-recipe', { id: bot.id, options: { includeRoutines: true } })
  assert.equal(exported.version, 2)
  assert.deepEqual(exported.routines.find(item => item.name === monthly.name), monthly)
  passed('native monthly recipe preserves day 1 at 10:00, with opt-in import off and exact version 2 export')
}

async function checkRoutine(window, app, profile, base) {
  const invoke = (channel, args) => window.webContents.executeJavaScript(
    `window.faibots.invoke(${JSON.stringify(channel)}, ${JSON.stringify(args)})`
  )
  assert.equal(app.getPath('userData'), profile)
  await checkCalendarRecipe(invoke)
  const recipe = routineEntry?.recipe
  assert(recipe?.routines?.length >= 2, 'The inbox recipe must contain distinct recurring jobs')
  const preview = await invoke('bots:preview-recipe', { recipe })
  assert.deepEqual(preview.recipe.routines, recipe.routines)
  const plain = await invoke('bots:import-recipe', { recipe })
  assert.deepEqual(await invoke('routines:list', { botId: plain.id }), [])
  const bot = await reviewedCopy(invoke, recipe, plain)
  assert.deepEqual(bot.mcpServerIds, [])
  const routines = await invoke('routines:list', { botId: bot.id })
  assert.equal(routines.length, recipe.routines.length)
  for (const routine of routines) {
    const original = recipe.routines.find(candidate => candidate.name === routine.name)
    assert(original, `Unexpected routine: ${routine.name}`)
    assert.equal(routine.prompt, original.prompt)
    assert.deepEqual(routine.schedule, original.schedule)
    assert.equal(routine.enabled, false)
    assert.equal(routine.webhookEnabled, false)
    assert.equal(routine.nextRunAt, undefined)
  }
  assert.deepEqual(await invoke('routines:runs', { botId: bot.id }), [])
  passed('native JSON import requires opt-in and saves every routine disabled without a scheduled run')

  const provider = await invoke('providers:save', {
    kind: 'openai-compatible', label: 'Marketplace routine fixture', enabled: true,
    baseUrl: base + '/v1', defaultModelId: fixtureModel
  })
  await invoke('bots:update', { id: bot.id, patch: { model: { providerId: provider.id, modelId: fixtureModel } } })
  const routine = routines.find(candidate => candidate.schedule.kind !== 'manual')
  assert(routine, 'Expected at least one schedule to test')
  const started = await invoke('routines:run-now', { id: routine.id })
  const result = await until(async () => {
    const run = (await invoke('routines:runs', { routineId: routine.id })).find(item => item.id === started.id)
    return run && run.status !== 'running' ? run : null
  }, 'routine run completed')
  assert.equal(result.status, 'done', result.error || result.summary)
  assert.equal(result.trigger, 'manual')
  assert.equal(result.taskPrompt, routine.prompt)
  assert(result.conversationId && result.entryId)
  const conversation = await invoke('conv:entries', { conversationId: result.conversationId })
  assert(conversation.entries.some(item => item.kind === 'message' && item.author.kind === 'bot' && item.text === fixtureReply))
  const after = await invoke('routines:list', { botId: bot.id })
  assert(after.every(item => !item.enabled && item.nextRunAt === undefined))
  passed('native Run now delivers the imported task and saves the loopback reply without enabling its schedule')
}

async function startFixture() {
  const prompts = []
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ object: 'list', data: [{ id: fixtureModel, object: 'model' }] }))
      return
    }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') { res.writeHead(404).end(); return }
    try {
      let body = ''
      for await (const chunk of req) body += chunk
      prompts.push(JSON.stringify(JSON.parse(body).messages))
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunk = (delta, finish_reason) => JSON.stringify({
        id: 'routine-fixture', object: 'chat.completion.chunk', created: 0,
        model: fixtureModel, choices: [{ index: 0, delta, finish_reason }]
      })
      res.end(`data: ${chunk({ role: 'assistant', content: fixtureReply }, null)}\n\ndata: ${chunk({}, 'stop')}\n\ndata: [DONE]\n\n`)
    } catch {
      res.writeHead(400).end()
    }
  })
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done))
  return { server, prompts, base: `http://127.0.0.1:${server.address().port}` }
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
    await waitDialog('Review marketplace bot')
    assert.equal((await invoke('bots:list')).length, proof.count)
    await click('Cancel')
    await waitEmpty()
    await assertStored(proof)
    passed('warm second-instance after restart still requires review and can be cancelled')
    return
  }

  await waitDialog('Review marketplace bot')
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
  await assert.rejects(invoke('marketplace:import', { token: first.token }), /Review this marketplace bot/)
  passed('cancelling preview creates nothing and invalidates the cancelled token')

  emit(protocolUrl, true)
  emit(protocolUrl)
  await waitDialog('Review marketplace bot')
  const retry = await invoke('marketplace:pending')
  assert.equal(retry.kind, 'recipe')
  assert.notEqual(retry.token, first.token)
  await invoke('marketplace:dismiss', { token: first.token })
  assert.equal((await invoke('marketplace:pending')).token, retry.token)
  assert.equal((await invoke('bots:list')).length, initialBots.length)
  passed('warm duplicate delivery opens a fresh review; stale cancellation cannot dismiss it')

  await assert.rejects(invoke('marketplace:import', { token: retry.token, options: { permissionOverrides: { 'not-in-recipe': 'ask' } } }), /Only permissions requested by the bot/)
  assert.equal((await invoke('marketplace:pending')).token, retry.token)
  assert.equal((await invoke('bots:list')).length, initialBots.length)
  passed('failed import validation leaves the review retryable without partial bot creation')

  // Use the actual button, then duplicate the same IPC request to test both guards.
  const results = await evaluate(`(async () => {
    const button = [...document.querySelectorAll('[role=dialog] button')].find(node => node.textContent.trim() === 'Create bot')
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
    await waitDialog('Could not open marketplace bot')
    const rejected = await invoke('marketplace:pending')
    assert.equal(rejected.kind, 'error')
    await assert.rejects(invoke('marketplace:import', { token: rejected.token }), /Review this marketplace bot/)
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
  assert(['cold', 'reopen', 'routines'].includes(mode) && profile && output, 'Use this script through its Node runner')
  assert(process.argv.includes(`--user-data-dir=${profile}`), 'An explicit disposable profile is required')
  useProfile(app, profile)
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
        if (mode === 'routines') await checkRoutine(window, app, profile, process.env.FAIBOTS_MARKETPLACE_FIXTURE)
        else await checkDesktop(window, app, mode, profile, diagnostics)
        assert.equal(diagnostics.registryAttempts, 0)
        passed('no protocol registration or real provider activation')
        const testedEntry = mode === 'routines' ? routineEntry : entry
        writeFileSync(join(output, `${mode}.json`), JSON.stringify({ mode, windows: release(), electron: process.versions.electron,
          recipeId: testedEntry.id, recipeSha256: testedEntry.sha256,
          ...(mode === 'routines' && { calendarRecipe: { id: calendarEntry.id, sha256: calendarEntry.sha256 } }),
          testedMainSha256: createHash('sha256').update(readFileSync(join(appRoot, 'out/main/index.js'))).digest('hex'),
          testedAppRoot: appRoot,
          profile, checks, diagnostics,
          limitations: ['Protocol events are synthetic; browser-to-installed-app OS dispatch is not exercised.', 'The routine uses a loopback model fixture and a new profile; real provider output quality is not evaluated.'] }, null, 2))
        finishSmoke(app)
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
  const outputRoot = process.env.FAIBOTS_MARKETPLACE_REPORT_DIR || tmpdir()
  mkdirSync(outputRoot, { recursive: true })
  const output = mkdtempSync(join(outputRoot, 'windows-smoke-'))
  const profile = join(output, 'profile')
  mkdirSync(profile)
  console.log(`Marketplace smoke evidence: ${output}`)
  const fixture = await startFixture()
  try {
    for (const mode of ['cold', 'reopen', 'routines']) {
      const runProfile = mode === 'routines' ? join(output, 'routine-profile') : profile
      if (mode === 'routines') mkdirSync(runProfile)
      await runElectron(__filename, runProfile, mode === 'cold' ? [protocolUrl] : [], {
        stage: mode, timeout: 60_000,
        env: { FAIBOTS_MARKETPLACE_SMOKE_MODE: mode, FAIBOTS_MARKETPLACE_SMOKE_PROFILE: runProfile,
          FAIBOTS_MARKETPLACE_SMOKE_OUTPUT: output, FAIBOTS_MARKETPLACE_FIXTURE: fixture.base }
      })
      assert.equal(fixture.prompts.length, mode === 'routines' ? 1 : 0)
    }
    const scheduled = routineEntry.recipe.routines.find(routine => routine.schedule.kind !== 'manual')
    assert(fixture.prompts[0].includes(JSON.stringify(scheduled.prompt).slice(1, -1)),
      'The exact imported prompt must reach the loopback fixture')
  } finally {
    fixture.server.close()
  }
  console.log(`Marketplace smoke passed; evidence: ${output}`)
}

if (process.versions.electron) runDesktop()
else runSmoke().catch(error => { console.error(error); process.exitCode = 1 })
