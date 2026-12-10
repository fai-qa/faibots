// Exercise the installed renderer bundle and real IPC with synthetic data and a loopback model.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { existsSync, mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')
const { startFixture } = require('./fixtures/desktop-metrics-model.cjs')
const { dashboardTurn, verifyDashboardAgent } = require('./fixtures/dashboard-agent.cjs')
const { checkGallery, checkLibrary } = require('./fixtures/workflow-library.cjs')
const { calendarReply, verifyCalendar } = require('./fixtures/calendar-once.cjs')
const { questionTurn, verifyQuestions } = require('./fixtures/user-question.cjs')

const root = resolve(__dirname, '..')
const input = 'The delivery team will collect the shipment at Gate Four.'
const output = 'Pickup confirmed at Gate Four. The delivery team is ready to proceed.'
const cardTitle = 'Dispatch brief'
const workflowTitle = 'Dispatch confirmation'
const routineTitle = 'Check pickup schedule'

async function until(check, label, timeout = 18_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error('Timed out waiting for ' + label)
}

function renderer(view) {
  const evaluate = async code => {
    try { return await view.executeJavaScript(code) }
    catch (error) { throw new Error('Renderer check failed: ' + code.slice(0, 160), { cause: error }) }
  }
  const invoke = (channel, params) => evaluate(`window.faibots.invoke(${JSON.stringify(channel)},${JSON.stringify(params)})`)
  const button = name => `[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.getClientRects().length&&[b.getAttribute('aria-label'),b.getAttribute('title'),b.textContent.trim()].includes(${JSON.stringify(name)}))`
  const control = name => `[...document.querySelectorAll('input,textarea,select')].find(e=>e.getClientRects().length&&(e.getAttribute('aria-label')===${JSON.stringify(name)}||[...(e.closest('label')?.querySelectorAll('span')??[])].some(s=>s.textContent.trim()===${JSON.stringify(name)})))`
  const click = async name => {
    await until(() => evaluate(`Boolean(${button(name)})`), name)
    await evaluate(`${button(name)}.click()`)
  }
  const fill = async (name, value) => {
    const field = control(name)
    await until(() => evaluate(`Boolean(${field})`), name)
    await evaluate(`(() => { const field=${field}; field.focus(); field.select() })()`)
    await view.insertText(value)
  }
  const select = async (name, value) => {
    const field = control(name)
    await until(() => evaluate(`Boolean(${field})`), name)
    await evaluate(`(() => { const field=${field}; field.value=${JSON.stringify(value)}; field.dispatchEvent(new Event('change',{bubbles:true})) })()`)
    assert.equal(await evaluate(`${field}.value`), value, name)
  }
  const contains = (text) => until(() => evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`), text)
  const route = async name => {
    await click(name)
    await until(() => evaluate(`[...document.querySelectorAll('h1,h2')].some(e=>e.textContent.trim()===${JSON.stringify(name)})`), name + ' heading')
  }
  return { evaluate, invoke, click, fill, select, contains, route }
}

async function exercise(view, profile, origin) {
  const { evaluate, invoke, click, fill, select, contains, route } = renderer(view)
  async function screenshot(name, readyText) {
    await contains(readyText)
    await evaluate('document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))')
    // Electron's compositor can still hold the prior page after React commits the new view.
    await delay(550)
    await view.capturePage()
    await delay(180)
    writeFileSync(join(profile, name + '.png'), (await view.capturePage()).toPNG())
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
  await invoke('settings:update', { userName: 'Alex Morgan' })
  const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Workspace fixture', baseUrl: origin,
    defaultModelId: 'local-measure', enabled: true })
  await invoke('bots:update', { id: bot.id, patch: { model: { providerId: provider.id, modelId: 'local-measure' } } })
  await reload()

  await require('./fixtures/provider-settings.cjs').verifySettingsPage({ ...renderer(view), screenshot, until })
  await route('Analytics')
  await contains('No model activity in this period')
  await select('Analytics period', '7')
  await route('Dashboard')
  await contains('Needs attention')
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

  await route('Workflows')
  await checkGallery({click,evaluate,screenshot})
  await click('New workflow')
  await fill('Workflow name', workflowTitle)
  await fill('Step name', 'Prepare pickup confirmation')
  await fill('Instructions', 'Confirm the pickup location.')
  await click('Add review')
  await fill('Step name', 'Approve dispatch')
  await click('Save workflow')
  const workflow = await until(async () => (await invoke('workflows:list')).find(w => w.name === workflowTitle), 'saved workflow')
  assert.deepEqual(workflow.steps.map(s => s.kind), ['task', 'review'])
  await checkLibrary({workflow,view,profile,click,fill,evaluate,invoke,contains,until})
  await until(() => evaluate("document.querySelectorAll('[aria-label=\"Execution order\"] > li').length === 3"), 'workflow map has input and both saved steps')
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Workflow map\"]').innerText.includes('calls/min')"), false, 'Workflow map omits unmeasured runtime telemetry')
  await fill('Run input', input)
  await click('Run workflow')
  const waiting = await until(async () => (await invoke('workflows:runs', { id: workflow.id })).find(r => r.status === 'waiting'), 'owner review', 35_000)
  await contains(output)
  await contains('Approve and continue')
  // Fit the workflow and pending review in one real desktop view for the release handout.
  const initialZoom = view.getZoomFactor()
  view.setZoomFactor(0.72)
  await evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
  await evaluate("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Approve and continue').scrollIntoView({block:'nearest'})")
  await screenshot('workflow-review', 'Approve and continue')
  view.setZoomFactor(initialZoom)
  await click('Approve and continue')
  const run = await until(async () => {
    const item = await invoke('workflows:run', { runId: waiting.id })
    return item.status === 'completed' && item
  }, 'completed workflow')
  assert.deepEqual(run.receipts.map(r => r.status), ['done', 'done'])
  assert.equal(run.output, output)
  assert(run.receipts[0].conversationId)
  await route('Analytics')
  await contains('Activity over time')
  await contains('Usage breakdown')
  await contains('Token usage was unavailable')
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
  await route('Analytics')
  await screenshot('analytics', 'Usage breakdown')
  await select('Chart metric', 'tokens')
  await contains('Input')
  await contains('Output')
  await contains('Token usage was unavailable')

  await route('Threads')
  await select('Thread view', 'unread')
  await select('Thread view', 'activity')
  await route('Schedule')
  await click('New routine')
  await fill('Name', routineTitle)
  await fill('Task', 'Review the fictional pickup details.')
  await click('Only when started')
  await click('Create routine')
  await contains(routineTitle)
  const savedRoutine = (await invoke('routines:list', { botId: bot.id })).find(r => r.name === routineTitle)
  assert.equal(savedRoutine?.schedule.kind, 'manual')
  await verifyCalendar({...renderer(view),bot,screenshot,until})
  await route('Marketplace')
  await fill('Search recipes', 'Inbox Signal')
  await click('Review Inbox Signal')
  await contains('Inbox Signal')
  const pending = await invoke('marketplace:pending')
  assert.equal(pending?.kind, 'recipe')
  assert.equal(pending.entry.name, 'Inbox Signal')
  assert.equal((await invoke('bots:list')).length, 1, 'Review alone must not import the recipe')
  await screenshot('marketplace-review', 'Create bot from recipe')
  await invoke('marketplace:dismiss', { token: pending.token })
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
  return { dashboard: cardTitle, workflow: run.status, workflowOutput: run.output, routine: savedRoutine.name, marketplaceReview: pending.entry.name }
}

function desktop() {
  const { app, shell } = require('electron')
  const [profile, origin] = process.argv.slice(-2)
  assert.equal(dirname(resolve(profile)), resolve(tmpdir()))
  assert(profile.startsWith(join(tmpdir(), 'faibots-workspace-smoke-')) && process.argv.includes('--user-data-dir=' + profile))
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  app.setPath('userData', profile)
  app.setAsDefaultProtocolClient = () => { throw Error('Unexpected protocol registration') }
  shell.openExternal = async () => { throw Error('Unexpected external account or link') }
  delete process.env.ELECTRON_RENDERER_URL
  app.once('browser-window-created', (_, win) => {
    win.setSize(1340, 860)
    const view = win.webContents
    view.once('did-finish-load', async () => {
      try {
        const receipt = await exercise(view, profile, origin)
        console.log(JSON.stringify({ status: 'passed', profile, ...receipt }))
        app.exit(0)
      } catch (error) {
        console.error(error)
        const snapshot = await view.executeJavaScript('document.body.innerText').catch(() => '')
        writeFileSync(join(profile, 'failure.txt'), String(error) + '\n' + snapshot)
        app.exit(1)
      }
    })
  })
  import(pathToFileURL(join(root, 'out/main/index.js')).href).catch(err => { console.error(err); app.exit(1) })
}

async function smoke() {
  const electron = process.env.FAIBOTS_SMOKE_ELECTRON || join(root, 'node_modules/electron/dist/electron.exe')
  assert(existsSync(electron), 'Use an existing Electron runtime via FAIBOTS_SMOKE_ELECTRON')
  const profile = mkdtempSync(join(tmpdir(), 'faibots-workspace-smoke-'))
  const codexProfile = join(profile, 'disposable-codex')
  mkdirSync(codexProfile)
  writeFileSync(join(codexProfile, 'config.toml'), 'cli_auth_credentials_store = "ephemeral"\ncheck_for_update_on_startup = false\n')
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
    const code = await new Promise((done, fail) => {
      const child = spawn(electron, [__filename, '--user-data-dir=' + profile, profile, fixture.url], {
        stdio: 'inherit', windowsHide: true, timeout: 160_000, env: { ...process.env, FAIBOTS_SMOKE_ELECTRON: electron, CODEX_HOME: codexProfile }
      })
      child.once('error', fail)
      child.once('close', done)
    })
    assert.equal(code, 0, 'Native workspace smoke failed. Evidence in ' + profile)
    assert.equal(requests, 9, 'One workflow call, one calendar run, three dashboard exchanges and four question exchanges')
  } finally {
    fixture.server.closeAllConnections()
    fixture.server.close()
  }
}

if (process.versions.electron) desktop()
else smoke().catch(error => { console.error(error); process.exitCode = 1 })
