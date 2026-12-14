// Commands choose a real application action. Only a separate Start can execute work.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const journey = require('./fixtures/windows-journey.cjs')

journey(__filename, {
  stages: ['commands', 'restart'],
  models: ['ledger'],
  reply(req) {
    const text = JSON.stringify(req.messages)
    assert.match(text, /Classify these inventory rows/)
    assert.match(text, /Shelf 4 has 7 units/)
    assert.doesNotMatch(text, /unsent draft|Wrong workflow/)
    return 'Shelf 4 is stocked.'
  },
  verify(calls) { assert.equal(calls.length, 1) },
  async run({ stage, profile, window, invoke, evaluate, type, key, button, wait, baseUrl }) {
    const box = 'main textarea[aria-label="Message fai"]'
    const write = text => type(text, box)
    const value = () => evaluate(sel => document.querySelector(sel)?.value, box)
    const selectAll = () => evaluate(sel => { const el = document.querySelector(sel); el.focus(); el.select() }, box)
    const seen = (label, flag = true) => wait('option ' + label + ' visible=' + flag, () => evaluate((label, flag) =>
      !![...document.querySelectorAll('main [role="option"]')].find(o => o.getAttribute('aria-label') === label) === flag, label, flag))
    const option = name => button(name, 'main [role="listbox"]')
    const visible = selector => wait(selector, () => evaluate(sel => !!document.querySelector(sel)?.getClientRects().length, selector))
    const file = join(profile, 'workflow.json')
    const draft = 'Keep this unsent draft. '
    const sameDraft = () => wait('unchanged composer and caret', () => evaluate((selector, draft) => {
      const input = document.querySelector(selector)
      return input?.value === draft && input.selectionStart === draft.length && input.selectionEnd === draft.length
    }, box, draft))
    const closeDialog = async () => {
      key('Escape')
      await wait('closed dialog', () => evaluate(() => !document.querySelector('[role="dialog"]')))
      await sameDraft()
    }
    try {
      if (stage === 'commands') {
        const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Offline test',
          baseUrl, enabled: true, defaultModelId: 'ledger' })
        const lead = (await invoke('bots:list')).find(bot => bot.isPrimary)
        await invoke('bots:update', { id: lead.id, patch: { model: { providerId: provider.id, modelId: 'ledger' } } })
        const token = randomUUID().slice(0, 7)
        await write('dir /s')
        assert.equal(await evaluate(() => !!document.querySelector('main [role="listbox"]')), false)
        await selectAll()
        // Simulate an actual paste event without replacing the user's clipboard.
        await evaluate(selector => {
          const el = document.querySelector(selector)
          const clipboardData = new DataTransfer()
          clipboardData.setData('text/plain', '/help')
          el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData }))
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, '/help')
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: '/help' }))
          el.setSelectionRange(5, 5)
          el.click()
        }, box)
        assert.equal(await value(), '/help')
        assert.equal(await evaluate(() => !!document.querySelector('main [role="listbox"]')), false)
        await selectAll()
        await write('https://example.test/path 12/04/2030 C:\\notes /tmp')
        assert.equal(await evaluate(() => !!document.querySelector('main [role="listbox"]')), false)
        await selectAll()
        await write('Ask /delegate')
        await option('Ask a specialist')
        await seen(lead.name + ' · @' + lead.handle)
        assert.equal(await value(), 'Ask @')
        key('Escape')
        await wait('bot menu closed', () => evaluate(() => !document.querySelector('main [role="listbox"]')))
        await selectAll()
        await write(draft + '/chart')
        await seen('Create a chart')
        key('Enter')
        await option('Line chart')
        await visible('[role="dialog"]')
        assert.equal(await evaluate(() => [...document.querySelectorAll('button[aria-pressed="true"]')].some(b => b.textContent === 'Line')), true)
        await closeDialog()
        await write('/diagram')
        await option('Create a diagram')
        await option('Timeline')
        await visible('[role="dialog"]')
        assert.equal(await evaluate(() => [...document.querySelectorAll('button[aria-pressed="true"]')].some(b => b.textContent === 'Timeline')), true)
        await closeDialog()
        await write('/export')
        await option('Export messages')
        await option('Word')
        await wait('Word export review', () => evaluate(() => document.querySelector('[role="dialog"]')?.innerText.includes('Export to Word')))
        await closeDialog()
        await write('/project')
        await option('Projects')
        const project = await invoke('projects:create', { name: 'Inventory ' + token, description: 'Test numbers' })
        await option(project.name)
        await wait('chosen project', () => evaluate(name => document.querySelector('main').innerText.includes(name), project.name))
        await button('Back in workspace')
        await sameDraft()
        await write('/workflow')
        await option('Workflows')
        const first = 'Stock ' + token
        const flow = await invoke('workflows:save', { name: first, steps: [
          { id: 'check', kind: 'task', name: 'Inventory', botId: lead.id, prompt: 'Classify these inventory rows.' },
          { id: 'approve', kind: 'review', name: 'Confirm classification' }
        ] })
        await seen(first)
        const revision = await invoke('workflows:save', { id: flow.id, revision: flow.revision, name: 'Review ' + token, steps: flow.steps })
        await seen(first, false)
        await seen(revision.name)
        const other = await invoke('workflows:save', { name: 'Other ' + token, steps: [
          { id: 'wrong', kind: 'task', name: 'Other', botId: lead.id, prompt: 'Wrong workflow.' }
        ] })
        await seen(other.name)
        await write(revision.name)
        await seen(other.name, false)
        await option(revision.name)
        const panel = 'section[aria-label="Start a run"]'
        await visible(panel)
        assert.equal(await evaluate(sel => document.querySelector(sel).innerText.includes('ledger · Offline test'), panel), true)
        assert.equal((await invoke('workflows:runs', { id: flow.id })).length, 0)
        await type('Shelf 4 has 7 units', panel + ' textarea')
        await button('Start run', panel)
        const runs = () => invoke('workflows:runs', { id: flow.id })
        const run = await wait('review gate', async () => (await runs()).find(row => row.status === 'waiting'))
        assert.equal(run.revision, revision.revision)
        assert.equal((await invoke('workflows:runs', { id: other.id })).length, 0)
        await button('Approve and continue')
        await wait('completed run', async () => (await runs())[0]?.status === 'completed')
        const result = await invoke('workflows:run', { runId: run.id })
        assert.match(result.output, /Shelf 4 is stocked/)
        await button('Back in workspace')
        await sameDraft()
        await write('/workflow')
        await option('Workflows')
        await seen(revision.name)
        const paused = await invoke('workflows:organize', { id: flow.id, revision: revision.revision, action: 'pause' })
        await wait('live pause', () => evaluate(() => document.querySelector('main [role="listbox"]')?.innerText.includes('Paused')))
        await assert.rejects(invoke('workflows:start', { id: flow.id, revision: paused.revision, input: '' }), /resume/i)
        await option(revision.name)
        await visible('[aria-label="Workflow organization"]')
        await button('Back in workspace')
        await sameDraft()
        writeFileSync(file, JSON.stringify({ paused, other, runId: run.id }))
      } else {
        const { paused, other, runId } = JSON.parse(readFileSync(file, 'utf8'))
        await sameDraft()
        await write('/workflow')
        await option('Workflows')
        await seen(other.name)
        await seen(paused.name)
        await invoke('workflows:delete', { id: other.id, revision: other.revision })
        await seen(other.name, false)
        await option(paused.name)
        await visible('[aria-label="Workflow organization"]')
        await button('Resume workflow')
        await wait('resumed via settings', async () => (await invoke('workflows:list')).some(w => w.id === paused.id && !w.paused))
        const retained = await invoke('workflows:run', { runId })
        assert.equal(retained.status, 'completed')
        assert.match(retained.output, /Shelf 4 is stocked/)
        await button('Back in workspace')
        await sameDraft()
        key('K', ['control'])
        await visible('[role="dialog"][aria-label="Jump to"]')
        await type(paused.name, '[role="dialog"] input')
        await button(paused.name, '[role="dialog"]')
        await visible('section[aria-label="Start a run"]')
        assert.equal((await invoke('workflows:runs', { id: paused.id })).length, 1)
        await checkActivity({ window, invoke, button, wait, evaluate }, retained)
      }
      console.log('Command journey passed', stage)
    } catch (err) {
      console.error(await evaluate(() => document.body.innerText.slice(-1360)))
      console.error('Editor', await value())
      throw err
    }
  }
})

async function checkActivity({ window, invoke, button, wait, evaluate }, completed) {
  const { route, select, contains } = require('./fixtures/windows-renderer.cjs').renderer(window.webContents)
  const activity = 'section[aria-label="Activity"]'
  const details = 'section[aria-label="Run details"]'
  const text = selector => evaluate(sel => document.querySelector(sel)?.textContent ?? '', selector)
  await route('Threads')
  await select('Thread view', 'activity')
  await wait('completed run alongside editable records', () => evaluate((selector, name) => {
    const root = document.querySelector(selector)
    return root?.innerText.includes(name) && [...root.querySelectorAll('button')].some(b => b.innerText === 'Edit tags & links' && !b.disabled)
  }, activity, completed.name))
  await select('Activity type', 'workflow')
  await contains('latest 30 runs')
  const namesake = await invoke('workflows:save', { name: completed.name,
    steps: [{ id: 'sign', kind: 'review', name: 'Inspect the delivery' }] })
  const waiting = await invoke('workflows:start', { id: namesake.id, revision: namesake.revision, input: 'Private sample 3794' })
  await contains('Awaiting your review')
  const rows = await text(activity)
  assert(rows.includes(waiting.id.slice(0, 8)) && rows.includes(completed.id.slice(0, 8)))
  assert.doesNotMatch(rows, /Shelf 4|Private sample|Edit tags/)
  const labels = await evaluate(sel => [...document.querySelectorAll(sel + ' li button')].map(b => b.getAttribute('aria-label')), activity)
  assert(labels.includes(`Review run ${waiting.name} ${waiting.id.slice(0, 8)}`))
  assert(labels.includes(`Open run ${completed.name} ${completed.id.slice(0, 8)}`))
  await button('Open run', activity)
  await wait('exact completed output', async () => (await text(details)).includes('Shelf 4 is stocked.'))
  assert((await text(details)).includes(completed.id.slice(0, 8)))
  await button('Back in workspace')
  await button('Review run', activity)
  await wait('exact namesake', async () => (await text(details)).includes('Private sample 3794'))
  assert((await text(details)).includes(waiting.id.slice(0, 8)))
  assert.equal((await invoke('workflows:run', { runId: waiting.id })).status, 'waiting')
  await button('Decline', details)
  await wait('explicit decline', async () => (await invoke('workflows:run', { runId: waiting.id })).status === 'cancelled')
  await button('Back in workspace')
  await contains('Cancelled')
  await invoke('workflows:delete', { id: namesake.id, revision: namesake.revision })
  await wait('only original history', async () => {
    const next = await text(activity)
    return next.includes(completed.id.slice(0, 8)) && !next.includes(waiting.id.slice(0, 8))
  })
  assert.equal((await invoke('workflows:runs', { id: completed.workflowId })).length, 1)
}
