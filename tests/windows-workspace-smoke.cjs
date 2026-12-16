// Exercise real IPC with synthetic data. FAIBOTS_SMOKE_ASAR selects an installer payload.
const assert = require('node:assert/strict')
const { useProfile, finishSmoke, runElectron } = require('./fixtures/windows-electron.cjs')
const { createHash } = require('node:crypto')
const { createReadStream, mkdtempSync, statSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')
const { startFixture } = require('./fixtures/desktop-metrics-model.cjs')
const { dashboardTurn, verifyDashboardAgent } = require('./fixtures/dashboard-agent.cjs')
const { checkWorkflowStudio } = require('./fixtures/workflow-studio.cjs')
const { calendarReply, verifyCalendar } = require('./fixtures/calendar-once.cjs')
const { questionTurn, verifyQuestions } = require('./fixtures/user-question.cjs')

const { renderer, until, captureRendered } = require('./fixtures/windows-renderer.cjs')
const { checkWelcome, checkWorkspaceLinks } = require('./fixtures/workspace-first-visit.cjs')

const root = resolve(__dirname, '..')
const packagedAsar = process.env.FAIBOTS_SMOKE_ASAR && resolve(process.env.FAIBOTS_SMOKE_ASAR)
const appSource = packagedAsar || root
const input = 'The delivery team will collect the shipment at Gate Four.'
const output = 'Pickup confirmed at Gate Four. The delivery team is ready to proceed.'
const cardTitle = 'Dispatch brief'
const workflowTitle = 'Dispatch confirmation'
const routineTitle = 'Check pickup schedule'
const workflowsOnly = process.argv.includes('--workflows-only')

async function exercise(view, profile, origin) {
  const { evaluate, invoke, click, fill, select, contains, route } = renderer(view)
  async function screenshot(name, readyText) {
    await contains(readyText)
    writeFileSync(join(profile, name + '.png'), await captureRendered(view, name))
  }
  const reload = async () => {
    const loaded = new Promise(done => view.once('did-finish-load', done))
    view.reload()
    await loaded
  }
  await until(() => evaluate('Boolean(document.querySelector(\'textarea[aria-label="Message fai"]\'))'), 'default fai chat')
  assert(await evaluate('typeof window.faibots?.invoke === "function"'), 'The production sandboxed preload must expose its IPC bridge; a demo renderer cannot qualify the release.')
  const [bot] = (await invoke('bots:list')).filter(b => b.isPrimary)
  assert(bot)
  if (!workflowsOnly) await checkWelcome({ ...renderer(view), screenshot, until })
  await invoke('settings:update', { userName: 'Alex Morgan' })
  const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Workspace fixture', baseUrl: origin,
    defaultModelId: 'local-measure', enabled: true })
  await invoke('bots:update', { id: bot.id, patch: { model: { providerId: provider.id, modelId: 'local-measure' } } })
  await reload()

  const workflowJourney = () => checkWorkflowStudio({ view, profile, renderer, until, reload, screenshot, input, output, workflowTitle })
  if (workflowsOnly) {
    const receipt = await workflowJourney()
    await route('Dashboard')
    await contains('Needs attention')
    await invoke('dashboard:list')
    return receipt
  }

  await until(() => evaluate(`Boolean(document.querySelector('button[aria-label^="Choose model for fai"]'))`), 'configured model picker')
  assert.doesNotMatch(await evaluate('document.body.innerText'), /Set up a model/)
  await checkWorkspaceLinks({ ...renderer(view), screenshot, until })
  await require('./fixtures/provider-settings.cjs').verifySettingsPage({ ...renderer(view), screenshot, until })
  await route('Analytics')
  await contains('No model activity in this period')
  await contains('No USD cost receipt')
  await select('Analytics period', '7')
  await route('Dashboard')
  await contains('Needs attention')
  await require('./fixtures/dashboard-workflow-review.cjs').checkDashboardWorkflowReview({ ...renderer(view), until })
  await click('Add card')
  await select('Card type', 'note')
  await fill('Title', cardTitle)
  await fill('Note text', input)
  await click('Save card')
  await contains(cardTitle)
  await click('Edit layout')
  await click('Make ' + cardTitle + ' wider')
  await until(async () => (await invoke('dashboard:list')).some(c => c.title === cardTitle && c.wide && c.content.text === input), 'saved wide note')
  await click('Add card')
  await select('Card type', 'live')
  await select('Data source', 'team')
  await fill('Title', 'Pickup team')
  await click('Save card')
  await click('Edit Pickup team')
  await select('Data source', 'schedule')
  await fill('Title', 'Pickup calendar')
  await click('Save card')
  await until(async () => (await invoke('dashboard:list')).some(c => c.title === 'Pickup calendar' && c.content.feed === 'schedule'), 'edited live card')
  await reload()
  await route('Dashboard')
  await contains(input)

  const workflow = await workflowJourney()
  await route('Analytics')
  await contains('Activity over time')
  await contains('Usage breakdown')
  await contains('Token usage was unavailable')
  await contains('Most-used models')
  assert(await evaluate("document.querySelector('table[aria-label=\"Usage breakdown\"]')?.innerText.includes('local-measure')"), 'Workflow turn appears under the model that ran it')
  await click('Chart Reported cost')
  await select('Analytics period', '30')
  await contains('Most-used models')
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Chart metric\"]').value"), 'cost', 'Period changes retain the chosen chart metric')
  assert(await evaluate("document.querySelector('[aria-label=\"Chart Reported cost\"]').innerText.includes('Unavailable')"), 'No USD receipt from the loopback model')
  const chartId = await verifyDashboardAgent({ ...renderer(view), bot, screenshot })
  await verifyQuestions({ ...renderer(view), bot, screenshot, reload })
  await route('Dashboard')
  await click('Edit layout')
  const cards = await invoke('dashboard:list')
  const chartIndex = cards.findIndex(c => c.id === chartId)
  assert(chartIndex >= 0)
  const chartTitle = cards[chartIndex].title
  for (let pos = chartIndex; pos > 0; pos--) {
    await click('Move ' + chartTitle + ' earlier')
    await until(async () => (await invoke('dashboard:list'))[pos - 1]?.title === chartTitle, 'move delivery chart')
  }
  if (!cards[chartIndex].wide) await click('Make ' + chartTitle + ' wider')
  await click('Finish editing')
  await screenshot('dashboard', chartTitle)
  await require('./fixtures/visual-export.cjs').verifyVisualExport({ ...renderer(view), view, profile, chartTitle, screenshot })
  await route('Analytics')
  await select('Chart metric', 'tokens')
  await contains('Input')
  await contains('Output')
  await contains('Token usage was unavailable')
  await screenshot('analytics', 'Usage breakdown')

  await route('Threads')
  await select('Thread view', 'unread')
  await select('Thread view', 'activity')
  await route('Schedule')
  // Today has no selectable time left at 23:59. Use a future day for the editor.
  await click('Next week')
  await click('New routine')
  await fill('Name', routineTitle)
  await fill('Task', 'Review the fictional pickup details.')
  await click('Only when started')
  await click('Create routine')
  await contains(routineTitle)
  const savedRoutine = (await invoke('routines:list', { botId: bot.id })).find(r => r.name === routineTitle)
  assert.equal(savedRoutine?.schedule.kind, 'manual')
  await click('Today')
  await verifyCalendar({...renderer(view),bot,screenshot,until})
  await route('Marketplace')
  await fill('Search marketplace', 'Inbox Signal')
  await click('Review bot Inbox Signal')
  await contains('Inbox Signal')
  const pending = await invoke('marketplace:pending')
  assert.equal(pending?.kind, 'recipe')
  assert.equal(pending.entry.name, 'Inbox Signal')
  assert.equal((await invoke('bots:list')).length, 1, 'Review alone must not import the recipe')
  await screenshot('marketplace-review', 'Create bot')
  await invoke('marketplace:dismiss', { token: pending.token })
  assert.equal((await invoke('bots:list')).length, 1, 'Cancellation must leave the workspace unchanged')
  await invoke('marketplace:review', { id: pending.entry.id })
  const review = await invoke('marketplace:pending')
  const installed = await invoke('marketplace:import', { token: review.token, options: { connectorNames: [] } })
  await invoke('marketplace:dismiss', { token: review.token })
  assert.deepEqual(installed.mcpServerIds, [])
  await invoke('bots:update', { id: installed.id, patch: { name: 'Personal inbox', availability: 'paused' } })
  const listing = async () => (await invoke('marketplace:list')).find(item => item.id === pending.entry.id)
  assert.deepEqual((await listing()).installs, [{ botId: installed.id, version: pending.entry.version }])
  await invoke('marketplace:review', { id: pending.entry.id })
  const duplicate = await invoke('marketplace:pending')
  assert.equal(duplicate.preview.duplicates.matches[0].name, 'Personal inbox')
  const refusal = await evaluate(`window.faibots.invoke('marketplace:import', { token: ${JSON.stringify(duplicate.token)} })
    .then(() => 'unexpected success', error => error.message)`)
  assert.match(refusal, /separate copy/)
  assert.equal((await invoke('bots:list')).length, 2, 'An unconfirmed copy must create nothing')
  await invoke('marketplace:dismiss', { token: duplicate.token })
  await invoke('bots:delete', { id: installed.id })
  assert.equal((await listing()).installs, undefined)
  assert.equal((await invoke('bots:list')).length, 1)
  await require('./fixtures/provider-settings.cjs').verifyProviderSettings({ ...renderer(view), screenshot, until, provider })
  const codex = await invoke('providers:save', { kind: 'codex', label: 'Codex', defaultModelId: 'default', enabled: true })
  const account = await invoke('providers:test', { id: codex.id })
  assert.equal(account.ok, false, 'The isolated test CLI has no customer account')
  assert.equal(account.billing, 'unknown')
  assert(account.codexLoginCommand?.endsWith(' login'), 'Signed-out Windows users receive a bundled CLI sign-in command')
  await click('Settings')
  await click('Models & providers')
  await click('Check Codex')
  await contains('Sign-in required')
  await contains('Copy sign-in command')
  return { dashboard: cardTitle, workflow, routine: savedRoutine.name, marketplaceReview: pending.entry.name }
}

function desktop() {
  const { app, shell } = require('electron')
  const [profile, origin] = process.argv.slice(-2)
  assert.equal(dirname(resolve(profile)), resolve(tmpdir()))
  assert(profile.startsWith(join(tmpdir(), 'faibots-workspace-smoke-')) && process.argv.includes('--user-data-dir=' + profile))
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  useProfile(app, profile)
  app.setAsDefaultProtocolClient = () => { throw Error('Unexpected protocol registration') }
  shell.openExternal = async () => { throw Error('Unexpected external account or link') }
  delete process.env.ELECTRON_RENDERER_URL
  app.once('browser-window-created', (_, win) => {
    if (workflowsOnly) win.setContentSize(1280, 800)
    else win.setSize(1340, 860)
    const view = win.webContents
    view.setBackgroundThrottling(false)
    view.once('did-finish-load', async () => {
      try {
        assert.equal(fileURLToPath(view.getURL()).toLowerCase(), join(appSource, 'out/renderer/index.html').toLowerCase(), 'Renderer loads from the selected build')
        const receipt = await exercise(view, profile, origin)
        console.log(JSON.stringify({ status: 'passed', profile, appSource, ...receipt }))
        finishSmoke(app, true)
      } catch (error) {
        console.error(error)
        const snapshot = await view.executeJavaScript('document.body.innerText').catch(() => '')
        writeFileSync(join(profile, 'failure.txt'), String(error) + '\n' + snapshot)
        app.exit(1)
      }
    })
  })
  import(pathToFileURL(join(appSource, 'out/main/index.js')).href).catch(err => { console.error(err); app.exit(1) })
}

async function smoke() {
  assert.equal(process.platform, 'win32')
  if (packagedAsar) assert(packagedAsar.toLowerCase().endsWith('.asar') && statSync(packagedAsar).isFile(), 'FAIBOTS_SMOKE_ASAR must point to the packaged ASAR file')
  const profile = mkdtempSync(join(tmpdir(), 'faibots-workspace-smoke-'))
  let requests = 0
  const fixture = await startFixture(messages => {
    requests++
    const calendar = calendarReply(messages)
    if (calendar !== undefined) return calendar
    const question = questionTurn(messages)
    if (question !== undefined) return question
    const dashboard = dashboardTurn(messages)
    if (dashboard !== undefined) return dashboard
    assert(JSON.stringify(messages).includes(input), 'The workflow must send its selected input')
    return output
  })
  try {
    const flags = workflowsOnly ? ['--workflows-only'] : []
    await runElectron(__filename, profile, [...flags, profile, fixture.url], { timeout: 160_000 })
    assert.equal(requests, workflowsOnly ? 2 : 10, 'Exactly one full workflow model call and one isolated step call, plus eight exchanges for the full workspace suite')
    if (packagedAsar) {
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(packagedAsar)) hash.update(chunk)
      console.log(JSON.stringify({appAsar:packagedAsar,sha256:hash.digest('hex'),modelExchanges:requests}))
    }
  } finally {
    fixture.server.closeAllConnections()
    fixture.server.close()
  }
}

if (process.versions.electron) desktop()
else smoke().catch(error => { console.error(error); process.exitCode = 1 })
