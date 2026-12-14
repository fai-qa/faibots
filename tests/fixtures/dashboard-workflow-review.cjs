const assert = require('node:assert/strict')
const { createServer } = require('node:net')

async function availablePort() {
  const probe = createServer()
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve) })
  const port = probe.address().port
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

async function checkBusyPort(invoke, original) {
  const probe = createServer()
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve) })
  const port = probe.address().port
  const { routinesPaused } = (await invoke('settings:get')).background
  try {
    await invoke('settings:update', { webhooks: { enabled: true, port } })
    const failed = await invoke('routines:webhook-status')
    assert.equal(failed.listening, false)
    assert.match(failed.error, /already used/)
    await new Promise(resolve => probe.close(resolve))
    await invoke('settings:update', { background: { routinesPaused: true } })
    assert.deepEqual(await invoke('routines:webhook-status'), failed, 'Pausing schedules cannot start an unavailable listener')
    await invoke('settings:update', { webhooks: { enabled: false } })
    await invoke('settings:update', { webhooks: { enabled: true } })
    assert.deepEqual(await invoke('routines:webhook-status'), { enabled: true, port, listening: true })
    assert.equal((await invoke('settings:get')).background.routinesPaused, true)
  } finally {
    if (probe.listening) await new Promise(resolve => probe.close(resolve))
    await invoke('settings:update', { webhooks: original, background: { routinesPaused } })
    assert.equal((await invoke('routines:webhook-status')).listening, false)
  }
}

async function checkDashboardWorkflowReview({ invoke, click, route, contains, evaluate, until }) {
  const original = (await invoke('settings:get')).webhooks
  assert.equal(original.enabled, false, 'This check uses a fresh test workspace')
  await checkBusyPort(invoke, original)
  const port = await availablePort()
  const flow = await invoke('workflows:save', { name: 'Dispatch handoff', steps: [{ id: 'gate', kind: 'review', name: 'Check delivery' }] })
  const { workflow, token } = await invoke('workflows:webhook', { id: flow.id, revision: flow.revision, action: 'enable' })
  const other = await invoke('workflows:save', { name: 'Unrelated workflow', steps: [{ id: 'other', kind: 'review', name: 'Other review' }] })
  try {
    await invoke('settings:update', { webhooks: { enabled: true, port } })
    await until(async () => (await invoke('routines:webhook-status')).listening, 'disposable loopback listener')
    await contains('Nothing needs review right now.')
    const input = 'Fictional pickup at gate 8'
    const send = (key, body) => fetch('http://127.0.0.1:' + port + '/workflows/' + flow.id + '/run', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': key, 'Content-Type': 'text/plain' },
      body
    })
    const reply = await send('delivery-1', input)
    assert.equal(reply.status, 202)
    const { runId } = await reply.json()
    await contains('1 workflow review waiting')
    await contains('Webhook run')
    assert.equal(await evaluate('document.body.innerText.includes(' + JSON.stringify(input) + ')'), false, 'The Dashboard omits event input')
    assert.deepEqual(await invoke('dashboard:workflow-reviews'), [
      { workflowId: flow.id, runId, workflowName: 'Dispatch handoff', stepName: 'Check delivery', webhook: true }
    ])
    const secondInput = 'Fictional pickup at gate 12'
    assert.equal((await send('delivery-2', secondInput)).status, 409, 'A waiting run keeps the next event from starting')
    await click('Review Dispatch handoff, Check delivery')
    await contains('Approve and continue')
    await contains(input)
    await route('Dashboard')
    await contains('1 workflow review waiting')
    await invoke('workflows:review', { runId, stepId: 'gate', approved: true })
    await contains('Nothing needs review right now.')
    assert.deepEqual(await invoke('dashboard:workflow-reviews'), [])
    assert.equal((await invoke('workflows:run', { runId })).status, 'completed')
    const next = await send('delivery-2', secondInput)
    assert.equal(next.status, 202)
    const { runId: nextId } = await next.json()
    assert.notEqual(nextId, runId)
    await contains('1 workflow review waiting')
    const replay = await send('delivery-2', secondInput)
    assert.equal(replay.status, 202)
    assert.equal((await replay.json()).runId, nextId, 'Redelivery finds the same accepted run')
    assert.equal((await invoke('workflows:runs', { id: flow.id })).length, 2)
    await click('Review Dispatch handoff, Check delivery')
    await contains(secondInput)
    await click('Decline')
    await route('Dashboard')
    await contains('Nothing needs review right now.')
    assert.deepEqual(await invoke('dashboard:workflow-reviews'), [])
    assert.equal((await invoke('workflows:run', { runId: nextId })).status, 'cancelled')
  } finally {
    await invoke('settings:update', { webhooks: original })
    await invoke('workflows:delete', { id: flow.id, revision: workflow.revision })
    await invoke('workflows:delete', { id: other.id, revision: other.revision })
  }
}
module.exports = { checkDashboardWorkflowReview }
