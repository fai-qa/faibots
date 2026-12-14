// Search, review, install, consult and reopen using real Windows rendering and IPC.
// A loopback fixture checks exactly which messages reached each model.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const journey = require('./fixtures/windows-journey.cjs')

const draft = 'Internal note for fai only. '
const brief = 'Compare 38 deliveries to our target of 40.'
const answer = '38 of 40 completed. A 95% result means two deliveries remain.'
const summary = 'The gap is two deliveries. Check the cause before promising a date.'
const rule = 'Check dates, units and missing inputs.'
journey(__filename, {
  stages: ['install', 'restart'],
  models: ['office', 'specialist'],
  reply(request) {
    const content = JSON.stringify(request.messages)
    if (request.model === 'specialist') {
      assert(content.includes(brief))
      assert(content.includes('One sentence for a manager'))
      assert(content.includes(rule), 'the installed private skill must reach the chosen recipient')
      assert(!content.includes(draft.trim()), 'the rest of the draft must not be handed off')
      return answer
    }
    assert(content.includes(answer))
    assert(!content.includes(rule), 'the coordinator must get only the result')
    return summary
  },
  verify(calls) {
    assert.deepEqual(calls.map(call => call.model), ['specialist', 'office'])
  },
  async run({ stage, profile, window, invoke, button, evaluate, type, wait, key, baseUrl }) {
    const file = join(profile, 'shop.json')
    const box = 'main textarea[aria-label="Message fai"]'
    const field = 'input[aria-label="Search marketplace"]'
    const visible = (text, scope = 'main') => wait(text, () => evaluate((text, scope) =>
      document.querySelector(scope)?.innerText.includes(text), text, scope))
    const find = async text => {
      await wait('search field', () => evaluate(sel => !!document.querySelector(sel), field))
      await evaluate(sel => document.querySelector(sel).select(), field)
      await type(text, field)
    }
    const picker = text => button(text, 'main [role="listbox"]')
    const searchResults = '[aria-label="Marketplace results"]'
    const sections = '[aria-label="Marketplace sections"]'
    const value = selector => evaluate(sel => document.querySelector(sel)?.value, selector)
    const result = (text, expected = true) => wait('result ' + text, () => evaluate((sel, text, expected) =>
      !!document.querySelector(sel) && document.querySelector(sel).innerText.includes(text) === expected, searchResults, text, expected))
    const within = (text, label) => visible(text, '[aria-label="' + label + '"]')
    const checkLayout = () => wait('marketplace fits the window', () => evaluate(() => {
      const page = document.querySelector('main [aria-label="Marketplace"]')
      const list = document.querySelector('main [aria-label="Marketplace results"]')
      return list?.children.length && [page, list, ...list.children].every(el => el.scrollWidth <= el.clientWidth + 1)
    }))
    const lead = (await invoke('bots:list')).find(b => b.isPrimary)
    const dm = await invoke('conv:open-dm', { botId: lead.id })
    const entries = async id => (await invoke('conv:entries', { conversationId: id })).entries
    const open = async () => { await type('/marketplace', box); await picker('Marketplace') }
    try {
      if (stage === 'install') {
        const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Storefront test',
          baseUrl, enabled: true, defaultModelId: 'office' })
        const model = modelId => ({ providerId: provider.id, modelId })
        await invoke('bots:update', { id: lead.id, patch: { model: model('office') } })
        await invoke('settings:update', { defaultModel: model('specialist') })
        const count = (await invoke('bots:list')).length
        const item = (await invoke('marketplace:list')).find(row => row.name === 'Business User')
        assert(item.taskAr && item.skillNames.length)
        assert.equal(item.installs, undefined)
        await type(draft, box)
        await open()
        await result(item.name)
        await checkLayout()
        await find('analyze spreadsheet')
        await result('Data explainer')
        await find('رسم بياني')
        await result('Chart editor')
        await button('Open editor Chart editor')
        await wait('visual editor ready', () => evaluate(() =>
          document.querySelector('[role="dialog"] [aria-label="Visual type"] [aria-pressed="true"]')?.textContent === 'Chart' &&
          !!document.querySelector('[role="dialog"] [aria-label="Export PNG"]:enabled')))
        key('Escape')
        await wait('editor closed', () => evaluate(() => !document.querySelector('[role="dialog"]')))
        assert.equal(await value(field), 'رسم بياني')
        await find('No matches ' + randomUUID())
        await visible('No matches in this view')
        await button('Search everything')
        await button('Bots', sections)
        await find('قَـرَار')
        await result(item.taskAr)
        await button('Review bot ' + item.name)
        await visible(item.requirements, '[role="dialog"]')
        await visible(item.example.prompt, '[role="dialog"]')
        await button('Cancel', '[role="dialog"]')
        await wait('dismissal', async () => !await invoke('marketplace:pending'))
        assert.equal((await invoke('bots:list')).length, count)
        await button('Skills', sections)
        await find(item.skillNames[0])
        await result('Private to ' + item.name)
        await button('Review bot ' + item.skillNames[0] + ' in ' + item.name)
        await button('Create and return to chat')
        await wait('original draft', async () => await value(box) === draft)
        assert.equal((await entries(dm.id)).length, 0)
        const listed = (await invoke('marketplace:list')).find(row => row.id === item.id)
        assert.equal(listed.installs.length, 1)
        const bot = (await invoke('bots:list')).find(b => b.id === listed.installs[0].botId)
        assert.deepEqual(bot.mcpServerIds, [])
        assert.equal(bot.model.modelId, 'specialist')
        const [skill] = await invoke('skills:list', { botId: bot.id })
        assert.equal(skill.name, item.skillNames[0])
        await evaluate(sel => { const el = document.querySelector(sel); el.setSelectionRange(el.value.length, el.value.length) }, box)
        await type('@' + bot.handle, box)
        await picker(bot.name + ' · @' + bot.handle)
        await picker('Assign a task')
        await type(brief + ' $', box)
        await picker(skill.name + ' · @' + bot.handle)
        await button('Review requests')
        const task = 'textarea[aria-label="Brief for @' + bot.handle + '"]'
        await wait('editable assignment', async () => typeof await value(task) === 'string')
        await evaluate(sel => document.querySelector(sel).select(), task)
        await type(brief, task)
        await type('One sentence for a manager', 'input[aria-label="Deliverable from @' + bot.handle + '"]')
        assert.equal(await value(task), brief)
        await button('Send requests')
        await wait('coordinator result', async () => (await entries(dm.id)).some(entry => entry.text === summary && !entry.isStreaming))
        const chats = await invoke('conv:list')
        assert.deepEqual(chats.find(c => c.id === dm.id).botIds, [lead.id])
        const exchange = chats.find(c => c.kind === 'exchange' && c.botIds.includes(bot.id))
        const received = await entries(exchange.id)
        assert(received.some(e => e.toolCall?.toolName === 'skill' && e.toolCall.status === 'done'))
        assert(received.some(e => e.text === answer))
        const receipt = (await entries(dm.id)).find(e => e.meta?.team).meta.team
        assert.deepEqual(receipt.requests.map(r => [r.mode, r.botId]), [['assign', bot.id]])
        const name = 'Office ' + randomUUID().slice(0, 8)
        await invoke('bots:update', { id: bot.id, patch: { name, availability: 'paused' } })
        writeFileSync(file, JSON.stringify({ name, botId: bot.id, itemId: item.id, original: item.name, skillId: skill.id }))
      } else {
        const { name, botId, itemId, original, skillId } = JSON.parse(readFileSync(file, 'utf8'))
        assert((await entries(dm.id)).some(entry => entry.text === summary))
        assert((await invoke('skills:list', { botId })).some(skill => skill.id === skillId))
        window.unmaximize()
        window.setSize(900, 610)
        await invoke('settings:update', { theme: 'light' })
        await wait('compact light window', () => evaluate(() =>
          !document.documentElement.classList.contains('dark') && window.innerWidth <= 920))
        await open()
        await checkLayout()
        await find(name)
        await result(original)
        await result('Paused')
        await button('Review bot ' + original)
        await within(name, 'Matching bots')
        assert(await evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].some(b => b.textContent === 'Create copy' && b.disabled)))
        await button('Cancel', '[role="dialog"]')
        await wait('dismissal', async () => !await invoke('marketplace:pending'))
        await invoke('bots:update', { id: botId, patch: { availability: 'active' } })
        await result('Added')
        await invoke('bots:update', { id: botId, patch: { availability: 'archived' } })
        await result('Archived')
        await invoke('bots:delete', { id: botId })
        await visible('No matches in this view')
        await find(original)
        await result(original)
        assert.equal((await invoke('marketplace:list')).find(row => row.id === itemId).installs, undefined)
        assert((await entries(dm.id)).some(entry => entry.text === summary))
      }
      console.log('Marketplace to assignment passed', stage)
    } catch (error) {
      console.error(await evaluate(() => document.querySelector('[role="dialog"]')?.innerText.slice(0, 390) ??
        document.querySelector('main')?.innerText.slice(0, 730)))
      throw error
    }
  }
})
