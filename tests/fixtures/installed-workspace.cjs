// Runs through the installed pages' ordinary preloads. The only model is a loopback fixture.
const assert = require('node:assert/strict')
const { startFixture } = require('./desktop-metrics-model.cjs')

async function workspace(mode, name, botId, chatId, endpoint) {
  const call = (channel, params) => window.faibots.invoke(channel, params)
  const until = async (read, label) => {
    for (let i = 0; i < 120; i++) {
      const value = await read()
      if (value) return value
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    throw Error('Installed workspace timed out waiting for ' + label)
  }
  const chart = { kind: 'chart', chartType: 'bar', seriesName: 'Plan', unit: 'orders',
    points: [{ label: 'Monday', value: 4 }, { label: 'Tuesday', value: 8 }],
    series: [{ name: 'Actual', values: [3, 7] }] }
  if (mode === 'workspace-seed') {
    await call('dashboard:add', { title: name, content: chart })
    const flow = await call('workflows:save', { name, steps: [{ id: 'dispatch', kind: 'review', name: 'Dispatch review' }] })
    await call('workflows:start', { id: flow.id, revision: flow.revision, input: 'Two dispatch days' })
    const settings = await call('settings:get')
    await call('settings:update', { notifications: { ...settings.notifications, enabled: true, sound: false },
      background: { ...settings.background, activityCompanion: true, activityPreviews: false } })
    const provider = await call('providers:save', { kind: 'openai-compatible', label: name, baseUrl: endpoint, defaultModelId: 'local-measure', enabled: true })
    await call('bots:update', { id: botId, patch: { model: { providerId: provider.id, modelId: 'local-measure' }, notify: true } })
    await call('conv:send', { conversationId: chatId, text: 'Confirm the installer fixture.', mentions: [], mentionsEveryone: false, attachmentPaths: [], clientNonce: name })
  }
  if (mode === 'reply') {
    return until(async () => (await call('conv:entries', { conversationId: chatId })).entries
      .some(e => e.kind === 'message' && e.author.kind === 'bot' && !e.isStreaming && e.text === 'Installer fixture confirmed.'), 'the local bot reply')
  }
  const cards = (await call('dashboard:list')).filter(c => c.title === name)
  const flows = (await call('workflows:list')).filter(f => f.name === name)
  if (cards.length !== 1 || flows.length !== 1) throw Error('Expected one installed chart and workflow.')
  const flow = flows[0]
  const run = await until(async () => (await call('workflows:runs', { id: flow.id })).find(r => r.status === 'waiting'), 'the saved review')
  if (mode === 'workspace-reopen') {
    await call('workflows:review', { runId: run.id, stepId: 'dispatch', approved: true })
    await until(async () => (await call('workflows:run', { runId: run.id })).status === 'completed', 'approval after restart')
  }
  const button = label => [...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label || b.textContent.trim() === label)
  const click = async label => (await until(() => button(label), label)).click()
  await click('Dashboard')
  await until(() => [...document.querySelectorAll('article')].some(el => el.innerText.includes(name) && el.innerText.includes('Actual')), 'the grouped chart in the installed dashboard')
  await click('Schedule')
  await until(() => document.querySelector('[aria-label="Routine calendar"]'), 'the installed calendar')
  const label = name + ' pickup'
  const readRoutine = async () => (await call('routines:list', { botId })).find(r => r.name === label)
  const now = new Date()
  let at = +new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2, 14, 25)
  if (mode === 'workspace-reopen') at = (await readRoutine())?.schedule.at
  if (!(at > Date.now())) throw Error('The installed one-time plan must stay in the future.')
  const date = new Date(at)
  const dayKey = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-')
  const dayButton = 'New routine on ' + dayKey
  if (!button(dayButton)) await click('Next week')
  if (mode === 'workspace-seed') {
    const owner = document.querySelector('select[aria-label="Routine owner"]')
    owner.value = botId
    owner.dispatchEvent(new Event('change', { bubbles: true }))
    await click(dayButton)
    const editor = await until(() => document.querySelector('input[aria-label="Routine date"]')?.closest('[role="dialog"]'), 'the date-cell editor')
    if (editor.querySelector('input[aria-label="Routine date"]').value !== dayKey) throw Error('The editor changed the selected calendar date.')
    const type = (field, value) => {
      const control = [...editor.querySelectorAll('input,textarea')].find(el => el.getAttribute('aria-label') === field ||
        [...el.closest('label')?.querySelectorAll('span') ?? []].some(span => span.textContent === field))
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value').set.call(control, value)
      control.dispatchEvent(new Event('input', { bubbles: true }))
    }
    type('Name', label)
    type('Task', 'Record the synthetic pickup time.')
    type('Routine time', '14:25')
    await click('Create routine')
  }
  const routine = await until(readRoutine, 'the one-time calendar record')
  if (routine.schedule.kind !== 'once' || routine.schedule.at !== at || routine.nextRunAt !== at) throw Error('One-time timestamp changed.')
  const clock = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  for (const view of ['Week', 'Month']) {
    await click(view)
    const event = await until(() => button(view)?.getAttribute('aria-pressed') === 'true' &&
      [...document.querySelectorAll('[aria-label="Routine calendar"] button')].find(b => b.innerText.includes(label) && b.innerText.includes(clock)), 'name and time in ' + view)
    event.click()
  }
  if ((await call('routines:runs', { routineId: routine.id })).length) throw Error('Future calendar fixture ran unexpectedly.')
  return { chartId: cards[0].id, content: cards[0].content, workflowId: flow.id, runId: run.id, review: mode === 'workspace-reopen' ? 'completed' : 'waiting',
    routineId: routine.id, routineAt: at }
}

async function companion(name) {
  for (let i = 0; i < 100; i++) {
    const snapshot = await window.faiCompanion?.state()
    if (!window.faibots && document.querySelector('.status[data-phase]') && snapshot?.items.some(item => item.name === name)) return true
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw Error('Expected the installed activity UI and its dedicated preload.')
}

async function qualify(mode, name, botId, chatId, evaluate) {
  let fixture, release, requests = 0
  try {
    if (mode === 'workspace-seed') {
      const gate = new Promise(resolve => { release = resolve })
      fixture = await startFixture(async messages => {
        assert(JSON.stringify(messages).includes('Confirm the installer fixture.'))
        requests++
        await gate
        return 'Installer fixture confirmed.'
      })
    }
    const args = [name, botId, chatId, fixture?.url]
    const saved = await evaluate('index.html', workspace, [mode, ...args])
    assert.deepEqual(saved.content.series, [{ name: 'Actual', values: [3, 7] }])
    assert.deepEqual(saved.content.points, [{ label: 'Monday', value: 4 }, { label: 'Tuesday', value: 8 }])
    if (fixture) {
      assert.equal(await evaluate('companion.html', companion, [name]), true)
      release()
      assert.equal(await evaluate('index.html', workspace, ['reply', ...args]), true)
      assert.equal(requests, 1)
    }
    return { chartId: saved.chartId, workflowId: saved.workflowId, runId: saved.runId, review: saved.review, companionOpened: !!fixture,
      routineId: saved.routineId, routineAt: saved.routineAt }
  } finally {
    release?.()
    fixture?.server.closeAllConnections()
    fixture?.server.close()
  }
}

module.exports = { qualify }
