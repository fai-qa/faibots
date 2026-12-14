// Create specialists through both desktop paths. Observe real discovery requests
// and the exact tool surface and connection instructions delivered to the model.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { localConnector } = require('./fixtures/loopback-connector.cjs')
const journey = require('./fixtures/windows-journey.cjs')

const marker = 'ELIGIBLE_LABEL_GUIDE'
journey(__filename, {
  stages: ['create', 'restart'],
  models: ['desk'],
  reply(request) {
    const tools = request.tools.filter(tool => tool.function.name.startsWith('mcp__'))
    const visible = JSON.stringify(request.messages).includes(marker)
    return 'Connector tools ' + tools.length + ', instructions ' + (visible ? 'present' : 'absent')
  },
  verify(calls) {
    assert.equal(calls.length, 5)
    assert.deepEqual(calls.map(call => call.tools.filter(tool => tool.function.name.startsWith('mcp__')).length), [0, 1, 0, 0, 0])
  },
  async run({ stage, profile, invoke, button, evaluate, type, wait, baseUrl }) {
    const proof = join(profile, 'manual-grants.json')
    const bots = () => invoke('bots:list')
    const get = async id => (await bots()).find(bot => bot.id === id)
    const grants = async id => (await get(id)).mcpServerIds
    if (stage === 'restart') {
      const { manual, quick, existing } = JSON.parse(readFileSync(proof, 'utf8'))
      assert.deepEqual(await grants(manual), [])
      assert.deepEqual(await grants(quick), [])
      assert.equal(await grants(existing), 'all')
      console.log('Reopened with the same existing and explicit access choices.')
      return
    }

    const suffix = randomUUID().slice(0, 8)
    const local = await localConnector('check_' + suffix)
    try {
      const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Local ' + suffix,
        baseUrl, enabled: true, defaultModelId: 'desk' })
      await invoke('settings:update', { defaultModel: { providerId: provider.id, modelId: 'desk' } })
      const existing = await invoke('bots:create', { name: 'Explicit ' + suffix, mcpServerIds: 'all' })
      const name = 'Report ' + suffix
      const server = await invoke('mcp:save', { name: 'Labels ' + suffix, transport: 'http', url: local.url,
        enabled: true, disabledTools: [], customInstructions: marker })
      const disabled = await invoke('mcp:save', { name: 'Closed ' + suffix, transport: 'http', url: local.url + '/off',
        enabled: false, disabledTools: [], customInstructions: '' })
      await button('New Bot')
      await type(name, '[role="dialog"] input[placeholder="Researcher"]')
      await button('Create bot', '[role="dialog"]')
      const bot = await wait('new specialist', async () => (await bots()).find(item => item.name === name))
      await button('Connectors')
      const toggle = 'Let ' + bot.name + ' use ' + server.name
      const wildcard = 'Every enabled connector'
      const enabled = label => evaluate(label => document.querySelector('[aria-label="' + label + '"]')?.getAttribute('aria-checked'), label)
      await wait('connector access', async () => !!await enabled(toggle))
      const dm = await invoke('conv:open-dm', { botId: bot.id })
      const ask = async n => {
        await invoke('conv:send', { conversationId: dm.id, text: 'Say hello ' + n, clientNonce: randomUUID(),
          mentions: [], mentionsEveryone: false, attachmentPaths: [] })
        const answer = await wait('answer ' + n, async () => (await invoke('conv:entries', { conversationId: dm.id })).entries
          .filter(e => e.kind === 'message' && e.author.botId === bot.id && !e.isStreaming)[n - 1])
        console.log('Turn', n, answer.text, 'transport requests', local.requests)
        return answer.text
      }
      assert.equal(local.requests, 0)
      assert.equal(await ask(1), 'Connector tools 0, instructions absent')
      assert.deepEqual(await grants(bot.id), [])
      assert.equal(await enabled(wildcard), 'false')
      assert.equal(local.requests, 0)
      await button(toggle)
      await wait('specific permission', async () => (await grants(bot.id))[0] === server.id)
      assert.equal(await ask(2), 'Connector tools 1, instructions present')
      assert(local.requests > 0)
      assert.equal(local.calls.length, 0)
      await button(wildcard)
      await wait('safe default focus', () => evaluate(() => document.activeElement?.textContent.trim() === 'Cancel'))
      await button('Cancel', '[role="dialog"]')
      assert.deepEqual(await grants(bot.id), [server.id])
      await button(wildcard)
      await button('Allow all connectors', '[role="dialog"]')
      await wait('all connections', async () => await grants(bot.id) === 'all')
      await button(wildcard)
      await wait('current enabled connections only', async () => JSON.stringify(await grants(bot.id)) === JSON.stringify([server.id]))
      assert.equal(await enabled('Let ' + bot.name + ' use ' + disabled.name), 'false')
      await button(toggle)
      await wait('explicit revocation', async () => (await grants(bot.id)).length === 0)
      const before = local.requests
      assert.equal(await ask(3), 'Connector tools 0, instructions absent')
      assert.equal(local.requests, before)

      // A new service should stay silent during Explore only. Revoking access
      // in the middle of discovery must also keep its data out of this turn.
      let listed = false, delayDiscovery = false
      const gate = Promise.withResolvers()
      const slow = await localConnector('slow_' + suffix, async () => {
        if (delayDiscovery) {
          listed = true
          await gate.promise
        }
      })
      try {
        const late = await invoke('mcp:save', { name: 'Slow ' + suffix, transport: 'http', url: slow.url,
          enabled: true, disabledTools: [], customInstructions: marker })
        const select = 'Let ' + bot.name + ' use ' + late.name
        await button(select)
        await wait('grant for second connection', async () => (await grants(bot.id))[0] === late.id)
        await invoke('tools:set-preset', { botId: bot.id, preset: 'explore' })
        assert.equal(await ask(4), 'Connector tools 0, instructions absent')
        assert.equal(slow.requests, 0)
        await invoke('tools:set-preset', { botId: bot.id, preset: 'configured' })
        delayDiscovery = true
        const later = ask(5)
        await wait('delayed discovery', () => listed)
        await button(select)
        await wait('revoked before the reply', async () => (await grants(bot.id)).length === 0)
        gate.resolve()
        assert.equal(await later, 'Connector tools 0, instructions absent')
        assert(slow.requests > 0)
        assert.equal(slow.calls.length, 0)
        await invoke('mcp:save', { ...late, enabled: false })
      } finally {
        gate.resolve()
        await slow.close()
      }

      await button('Close details')
      await button('New chat (Ctrl+Shift+N)')
      const quickName = 'Quick ' + suffix
      await type(quickName, 'input[aria-label="Start a chat with"]')
      await wait('quick-create choice', () => evaluate(name => document.querySelector('main')?.innerText.includes(name), quickName))
      await evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', bubbles: true, isComposing: true
      })))
      assert.equal((await bots()).filter(item => item.name === quickName).length, 0)
      // Two Enter events can arrive before the directory returns a single new recipient.
      await evaluate(() => {
        for (let i = 0; i < 2; i++)
          document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      const quick = await wait('quick-created specialist', async () => (await bots()).find(item => item.name === quickName))
      await wait('selected new recipient', () => evaluate(name => !!document.querySelector('[aria-label="Remove ' + name + '"]'), quickName))
      assert.deepEqual(quick.mcpServerIds, [])
      assert.equal((await bots()).filter(item => item.name === quickName).length, 1)
      assert.equal(await grants(existing.id), 'all')
      assert.equal(local.calls.length, 0)
      await invoke('mcp:save', { ...server, enabled: false })
      writeFileSync(proof, JSON.stringify({ manual: bot.id, quick: quick.id, existing: existing.id }))
    } finally { await local.close() }
  }
})
