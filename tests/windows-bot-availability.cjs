const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const journey = require('./fixtures/windows-journey.cjs')

journey(__filename, {
  stages: ['pause', 'archive', 'restore'],
  models: ['journal-test'],
  reply: () => 'The sample ledger balanced.',
  verify: calls => { assert.equal(calls.length, 2) },
  async run({ stage, profile, invoke, button, evaluate, type, wait, baseUrl }) {
    const file = join(profile, 'reviewer.json')
    if (stage === 'pause') {
      const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Test journal',
        baseUrl, enabled: true, defaultModelId: 'journal-test' })
      const name = 'Reviewer ' + randomUUID().slice(0, 7)
      const bot = await invoke('bots:create', { name, model: { providerId: provider.id, modelId: 'journal-test' } })
      const dm = await invoke('conv:open-dm', { botId: bot.id })
      writeFileSync(file, JSON.stringify({ name, botId: bot.id, conversationId: dm.id }))
    }
    const { name, botId, conversationId } = JSON.parse(readFileSync(file, 'utf8'))
    const composer = 'main textarea[aria-label="Message ' + name + '"]'
    const bot = async () => (await invoke('bots:list')).find(b => b.id === botId)
    const state = async () => (await bot()).availability ?? 'active'
    const messages = async () => (await invoke('conv:entries', { conversationId })).entries.filter(e => e.kind === 'message')
    const send = () => invoke('conv:send', { conversationId, text: 'Check this fictional ledger.', clientNonce: randomUUID(),
      mentions: [], mentionsEveryone: false, attachmentPaths: [] })
    const confirm = async (action, next) => {
      await button(action + ' bot', '[role="dialog"]')
      await wait(next, async () => (await state()) === next)
    }
    if (stage === 'pause') {
      await button('Open ' + name)
      await send()
      await wait('the original answer', async () => (await messages()).some(e => !e.isStreaming && e.text === 'The sample ledger balanced.'))
      await type('Keep this unsent draft', composer)
      await wait('the typed draft', () => evaluate(selector => document.querySelector(selector)?.value === 'Keep this unsent draft', composer))
      await button('More actions for ' + name)
      await button('Pause bot', '[role="menu"]')
      await button('Cancel', '[role="dialog"]')
      assert.equal(await state(), 'active')
      await button('More actions for ' + name)
      await button('Pause bot', '[role="menu"]')
      await confirm('Pause', 'paused')
      await wait('read-only chat', () => evaluate(selector => !document.querySelector(selector) && document.querySelector('main').innerText.includes('Resume bot'), composer))
      await assert.rejects(send, /paused/i)
      assert.equal((await messages()).length, 2)
    } else if (stage === 'archive') {
      assert.equal(await state(), 'paused')
      await button('Open ' + name + ', Paused')
      await button('Resume bot', 'main')
      await confirm('Resume', 'active')
      await wait('the preserved draft', () => evaluate(selector => document.querySelector(selector)?.value === 'Keep this unsent draft', composer))
      await button('More actions for ' + name)
      await button('Archive bot', '[role="menu"]')
      await confirm('Archive', 'archived')
      await assert.rejects(send, /archived/i)
    } else {
      assert.equal(await state(), 'archived')
      await button('Archived bots (1)')
      await button('Open ' + name + ', Archived')
      await wait('history', () => evaluate(() => document.querySelector('main').innerText.includes('The sample ledger balanced.')))
      await button('Restore bot', 'main')
      await confirm('Restore', 'active')
      assert.equal((await messages()).length, 2)
      await send()
      await wait('the next answer', async () => (await messages()).filter(e => !e.isStreaming && e.text === 'The sample ledger balanced.').length === 2)
    }
    console.log('Bot availability passed', stage)
  }
})
