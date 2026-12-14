// A source can be withdrawn while a second tool is waiting for the owner.
// Check what actually reaches the local model, including the tool batch.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const journey = require('./fixtures/windows-journey.cjs')

const secret = 'disposable-entrance-42'
const tool = (name, args, index) => ({ index, id: 'test-' + index, type: 'function', function: { name, arguments: JSON.stringify(args) } })
const asked = request => request.tools.some(t => t.function.name === 'read_project_result')
const batch = request => request.messages.filter(m => m.role === 'tool')

journey(__filename, {
  models: ['test-model'],
  stages: ['withdraw', 'reopen'],
  reply(request) {
    if (!asked(request)) return 'Ordinary reply'
    if (batch(request).length) return 'Checked the selected result'
    return { tool_calls: [
      tool('read_project_result', {}, 0),
      tool('ask_user', { question: 'Include the opening time?', options: ['Yes', 'No'] }, 1)
    ] }
  },
  async run({ profile, stage, baseUrl, invoke, wait }) {
    const chief = (await invoke('bots:list')).find(b => b.isPrimary)
    const dm = await invoke('conv:open-dm', { botId: chief.id })
    const entries = async () => (await invoke('conv:entries', { conversationId: dm.id, limit: 100 })).entries
    const heard = text => wait(text, async () => (await entries()).some(e => e.text.includes(text)))
    if (stage === 'reopen') {
      await heard('The selected project result is unavailable')
      await heard('Checked the selected result')
      await invoke('conv:send', { conversationId: dm.id, text: 'Start an unrelated task', clientNonce: randomUUID(),
        mentions: [], mentionsEveryone: false, attachmentPaths: [] })
      await heard('Ordinary reply')
      assert(!JSON.stringify(await entries()).includes(secret))
      return
    }
    const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Local proof', baseUrl,
      defaultModelId: 'test-model', enabled: true })
    await invoke('bots:update', { id: chief.id, patch: { model: { providerId: provider.id, modelId: 'test-model' } } })
    const projectId = (await invoke('projects:create', { name: 'Access ' + randomUUID().slice(-6) })).id
    const path = join(profile, 'site.md')
    writeFileSync(path, 'Gate: ' + secret)
    await invoke('projects:attach-notes', { projectId, paths: [path] })
    const { itemId } = (await invoke('content:project', { projectId })).library[0]
    const select = selected => invoke('content:select', { projectId, itemId, selected })
    const scope = (await invoke('session:project', { projectId })).address
    for (const withdraw of [true, false]) {
      if (!withdraw) await select(true)
      const { session } = await invoke('session:open', { ...scope, mode: 'fresh' })
      const result = await invoke('session:lookup', { ...scope, sessionId: session.id, query: 'Gate', requestId: randomUUID() })
      assert(JSON.stringify(result).includes(secret))
      const sent = await invoke('session:ask-fai', { ...scope, sessionId: session.id, answerId: result.id,
        requestId: randomUUID(), instruction: 'Check my selection' })
      assert.equal(sent.conversationId, dm.id)
      const question = await wait('question after reading selected evidence', async () =>
        (await entries()).find(e => e.meta?.userQuestion?.status === 'pending')?.meta.userQuestion)
      if (withdraw) await select(false)
      await invoke('questions:respond', { questionId: question.id, action: 'answer', text: 'Yes' })
      await heard(withdraw ? 'The selected project result is unavailable' : 'Checked the selected result')
      assert.equal((await entries()).find(e => e.meta?.userQuestion?.id === question.id).meta.userQuestion.status,
        withdraw ? 'interrupted' : 'answered')
    }
  },
  verify(calls) {
    const selected = calls.filter(asked)
    assert.equal(selected.filter(request => !batch(request).length).length, 2, 'two deliberate selections')
    const disclosed = calls.filter(request => JSON.stringify(request.messages).includes(secret))
    assert.equal(disclosed.length, 1, 'only the authorized tool batch may carry source text')
    assert.equal(selected.length, 3, 'withdrawal must stop before the next model request')
    assert.equal(disclosed[0], selected[2])
    assert.match(JSON.stringify(batch(disclosed[0])), /answered/)
    assert.equal(calls.length, 4)
    assert(!JSON.stringify(calls.at(-1).messages).includes('Check my selection'))
    console.log('Passed selected source withdrawal, deliberate reselection and unrelated chat after restart.')
  }
})
