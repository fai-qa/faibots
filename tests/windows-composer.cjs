// Real key input, model transport, scope decisions and restart with random bot identities.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const journey = require('./fixtures/windows-journey.cjs')

const summary = 'The combined recommendation is to keep seven units.'
journey(__filename, {
  stages: ['request', 'restore'],
  models: ['coordinator', 'reader', 'writer'],
  reply(request) {
    const evidence = JSON.stringify(request.messages)
    if (request.model === 'reader') {
      assert.match(evidence, /Check the sum/)
      assert.doesNotMatch(evidence, /Choose an opening|recommendation in one line|private-note.md/)
      return 'Three plus four is seven.'
    }
    if (request.model === 'writer') {
      assert.match(evidence, /Choose an opening/)
      assert.match(evidence, /recommendation in one line/)
      assert.doesNotMatch(evidence, /Check the sum|stock.csv|private-note.md/)
      return 'Lead with the recommendation.'
    }
    assert.match(evidence, /Three plus four is seven/)
    assert.match(evidence, /Lead with the recommendation/)
    return summary
  },
  verify(calls) {
    assert.deepEqual(calls.map(c => c.model), ['reader', 'writer', 'coordinator'])
  },
  async run({ stage, profile, invoke, button, evaluate, type, wait, key, baseUrl, window }) {
    const file = join(profile, 'specialists.json')
    const box = 'main textarea[aria-label="Message fai"]'
    const write = text => type(text, box)
    const visible = text => wait(text, () => evaluate(text => document.querySelector('main').innerText.includes(text), text))
    const option = label => wait('option ' + label, () => evaluate(label => [...document.querySelectorAll('[role="option"]')].some(el =>
      el.getAttribute('aria-label') === label && el.getClientRects().length), label))
    const lead = (await invoke('bots:list')).find(b => b.isPrimary)
    const dm = await invoke('conv:open-dm', { botId: lead.id })
    const entries = async () => (await invoke('conv:entries', { conversationId: dm.id })).entries
    const change = (id, patch) => invoke('bots:update', { id, patch })
    const label = bot => bot.name + ' · @' + bot.handle
    const choose = async (bot, role) => {
      await write('@' + bot.handle)
      await button(label(bot))
      await button(role)
    }
    const answer = async () => (await entries()).find(e => e.text === summary && !e.isStreaming)
    try {
      if (stage === 'request') {
        const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Office test',
          baseUrl, enabled: true, defaultModelId: 'coordinator' })
        const model = modelId => ({ providerId: provider.id, modelId })
        await change(lead.id, { model: model('coordinator') })
        const id = randomUUID().slice(0, 7)
        const name = 'Inventory ' + id
        await write('Consult @')
        await option(label(lead))
        const reader = await invoke('bots:create', { name, description: 'تحليل المخزون', model: model('reader') })
        await option(label(reader))
        const writer = await invoke('bots:create', { name, model: model('writer') })
        await option(label(writer))
        await write('المخزون')
        await option(label(reader))
        key('Enter')
        await button('Ask once')
        await write('Check the sum and ask ')
        await choose(writer, 'Assign a task')
        await write('Choose an opening')
        const files = ['stock.csv', 'private-note.md'].map(name => join(profile, name))
        writeFileSync(files[0], 'quantity\n3\n4\n')
        writeFileSync(files[1], 'Private to the coordinator')
        require('electron').dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
        await button('Attach files')
        await visible('private-note.md')
        await button('Review requests')
        await button('Back', '[role="dialog"]')
        assert.equal((await entries()).length, 0)
        await button('Review requests')
        await type('A recommendation in one line', 'input[aria-label="Deliverable from @' + writer.handle + '"]')
        assert.equal(await evaluate(() => document.querySelectorAll('[role="dialog"] input:checked').length), 0)
        await evaluate(handle => document.querySelector('[aria-label="Share stock.csv with @' + handle + '"]').click(), reader.handle)
        await button('Send requests')
        await wait('combined recommendation', answer)
        await visible('2 answered')
        const receipt = (await entries()).find(e => e.meta?.team).meta.team
        assert.deepEqual(receipt.requests.map(r => [r.botId, r.mode, r.files]), [[reader.id, 'ask', [0]], [writer.id, 'assign', []]])
        const chats = await invoke('conv:list')
        assert.deepEqual(chats.find(c => c.id === dm.id).botIds, [lead.id])
        for (const bot of [reader, writer]) {
          const conversationId = chats.find(c => c.kind === 'exchange' && c.botIds.includes(bot.id)).id
          const exchange = (await invoke('conv:entries', { conversationId })).entries
          assert.deepEqual(exchange.flatMap(e => e.attachments.map(a => a.name)), bot === reader ? ['stock.csv'] : [])
        }
        const title = 'Inventory board ' + id
        const group = await invoke('conv:create-group', { title, botIds: [lead.id, writer.id] })
        const members = async () => (await invoke('conv:list')).find(c => c.id === group.id).botIds
        const groupBox = 'main textarea[aria-label="Message group"]'
        await button('Open ' + title)
        await type('@' + reader.handle, groupBox)
        await button(label(reader))
        await button('Invite to group…')
        await button('Cancel', '[role="dialog"]')
        assert.deepEqual(await members(), group.botIds)
        await evaluate(sel => document.querySelector(sel).click(), groupBox)
        await button(label(reader))
        await button('Invite to group…')
        await button('Invite to group', '[role="dialog"]')
        await wait('explicit group invitation', async () => (await members()).includes(reader.id))
        await wait('invitation removed from draft', () => evaluate(sel => !document.querySelector(sel)?.value, groupBox))
        assert.equal((await invoke('conv:entries', { conversationId: group.id })).entries.filter(e => e.kind === 'message').length, 0)
        await button('Open fai')
        await choose(reader, 'Ask once')
        await write('New brief')
        const renamed = await change(reader.id, { name: 'Ledger ' + id, handle: 'ledger' + id })
        await visible('Ask @' + renamed.handle)
        await button('Review requests')
        await wait('previous name', () => evaluate(() => document.querySelector('[role="dialog"]')?.innerText.includes('renamed from')))
        await button('Back', '[role="dialog"]')
        await change(reader.id, { availability: 'paused' })
        await button('Review requests')
        await wait('paused recipient', () => evaluate(() => {
          const dialog = document.querySelector('[role="dialog"]')
          return /paused/i.test(dialog?.innerText) && [...dialog.querySelectorAll('button')].some(b => b.textContent === 'Send requests' && b.disabled)
        }))
        await button('Back', '[role="dialog"]')
        writeFileSync(file, JSON.stringify({ reader, renamed }))
      } else {
        const { reader, renamed } = JSON.parse(readFileSync(file, 'utf8'))
        await visible('Ask @' + renamed.handle)
        await visible('2 answered')
        assert(await answer())
        await invoke('bots:delete', { id: reader.id })
        await visible('@' + reader.handle + ' · unavailable')
        await button('Review requests')
        await wait('removed specialist', () => evaluate(() => document.querySelector('[role="dialog"]')?.innerText.includes('or restore')))
        await button('Back', '[role="dialog"]')
        assert(await answer())
        // Remove a chip and immediately select the rest before a paint.
        await evaluate(async (selector, name) => {
          const button = [...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === name)
          button.click()
          await Promise.resolve()
          const input = document.querySelector(selector)
          input.select()
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          if (input.selectionStart || input.selectionEnd !== input.value.length) throw Error('Lost selection after chip removal')
        }, box, 'Remove Ask @' + reader.handle)
        assert(await answer())
        await write('@' + renamed.handle)
        await visible('No matching bots')
        assert.equal(await evaluate(selector => document.querySelector(selector).value, box), '@' + renamed.handle)
        key('Escape')
      }
      console.log('Composer collaboration passed', stage)
    } catch (error) {
      console.error(await evaluate(() => document.querySelector('main')?.innerText.slice(-1100) + '\n' +
        document.querySelector('[role="dialog"]')?.innerText + '\n' + document.querySelector('main textarea')?.value))
      throw error
    }
  }
})
