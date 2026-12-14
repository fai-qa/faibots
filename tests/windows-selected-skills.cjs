// A live picker, skill files, actual tool authorization and a local streaming model.
// Only the chosen recipient can see its exact instructions. A typed $ is just text.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { join, relative, isAbsolute } = require('node:path')
const journey = require('./fixtures/windows-journey.cjs')

const direct = 'Apply the blue inventory tag.'
const combined = 'The specialist chose seven boxes.'
journey(__filename, {
  stages: ['select', 'restart'],
  models: ['desk', 'counter'],
  reply(request, calls) {
    const messages = JSON.stringify(request.messages)
    if (request.model === 'counter') {
      assert.match(messages, /COUNT_ONLY_RULE/)
      assert.match(messages, /Check the stock/)
      assert.doesNotMatch(messages, /DESK_ONLY_RULE|CONTEXT_FILE|blue inventory/)
      return 'Counted seven boxes.'
    }
    assert.doesNotMatch(messages, /COUNT_ONLY_RULE/)
    if (calls.length === 1) {
      assert.match(messages, /DESK_ONLY_RULE/)
      const path = messages.match(/skill:\/\/sk_[a-f0-9]+\/tag\.txt/)?.[0]
      assert(path, 'the chosen skill must expose its own supporting file')
      return { tool_calls: [{ index: 0, id: 'tag-read', type: 'function',
        function: { name: 'read_file', arguments: JSON.stringify({ path }) } }] }
    }
    if (calls.length === 2) {
      assert.match(messages, /CONTEXT_FILE/)
      // The standard system prompt names the bot workspace. No skill
      // directory should appear there or in the new instruction and tool data.
      assert(!/[\\/]+skills[\\/]+tag-/i.test(messages))
      assert(!/AppData|faibots-journey/.test(JSON.stringify(request.messages.filter(m => m.role !== 'system'))))
      assert(request.messages.some(m => m.role === 'tool' && m.content.startsWith('skill://')))
      return direct
    }
    assert.match(messages, /Counted seven boxes/)
    assert.doesNotMatch(messages, /DESK_ONLY_RULE|CONTEXT_FILE/)
    return combined
  },
  verify(calls) { assert.deepEqual(calls.map(item => item.model), ['desk', 'desk', 'counter', 'desk']) },
  async run({ stage, profile, window, invoke, button, evaluate, type, wait, key, baseUrl }) {
    const box = 'main textarea[aria-label="Message fai"]'
    const write = text => type(text, box)
    const value = () => evaluate(sel => document.querySelector(sel).value, box)
    const selectAll = () => evaluate(sel => document.querySelector(sel).select(), box)
    const visible = text => wait(text, () => evaluate(text => document.querySelector('main').innerText.includes(text), text))
    const label = (bot, skill) => skill.name + ' · @' + bot.handle
    const seen = (name, present = true) => wait('option ' + name + ' visible=' + present, () =>
      evaluate((name, present) => [...document.querySelectorAll('main [role="option"]')].some(el =>
        el.getAttribute('aria-label') === name) === present, name, present))
    const closed = () => wait('menu closed', () => evaluate(() => !document.querySelector('main [role="listbox"]')))
    const chip = (bot, skill) => 'Remove $' + skill.name + ' for @' + bot.handle
    const chosen = (bot, skill) => wait(chip(bot, skill), () => evaluate(name =>
      [...document.querySelectorAll('main button')].some(el => el.getAttribute('aria-label') === name), chip(bot, skill)))
    const file = join(profile, 'selections.json')
    const lead = (await invoke('bots:list')).find(b => b.isPrimary)
    const dm = await invoke('conv:open-dm', { botId: lead.id })
    const entries = async () => (await invoke('conv:entries', { conversationId: dm.id })).entries
    const complete = text => wait('answer ' + text, async () => (await entries()).find(e => e.text === text && !e.isStreaming))
    const permission = mode => invoke('tools:set-permission', { botId: lead.id, toolName: 'skill', mode })
    const assign = skillIds => invoke('bots:update', { id: lead.id, patch: { skillIds } })
    // Native window deactivation blurs the textarea and dismisses its menu even
    // when the DOM activeElement is unchanged. Keep page focus in this disposable
    // renderer without stealing the desktop. Real element focus changes still apply.
    const debuggerApi = window.webContents.debugger
    debuggerApi.attach('1.3')
    try {
      await debuggerApi.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
      await wait('focused chat page', () => evaluate(() => document.hasFocus()))
      if (stage === 'select') {
        const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Stock office',
          baseUrl, enabled: true, defaultModelId: 'desk' })
        const model = modelId => ({ providerId: provider.id, modelId })
        await invoke('bots:update', { id: lead.id, patch: { model: model('desk') } })
        await permission('ask')
        const token = randomUUID().slice(0, 8)
        const specialist = await invoke('bots:create', { name: 'Counting ' + token, model: model('counter') })
        await write('Price $250 and $PATH')
        await closed()
        await selectAll()
        await write('Use $')
        await seen('Manage skills for @' + lead.handle)
        const input = { name: 'tag-' + token, description: 'ترقيم المخزون', body: 'DESK_ONLY_RULE. Read tag.txt for the label.' }
        const skill = await invoke('skills:save', input)
        const path = relative(profile, skill.dir)
        assert(path && !path.startsWith('..') && !isAbsolute(path))
        writeFileSync(join(skill.dir, 'tag.txt'), 'CONTEXT_FILE Blue')
        await seen(label(lead, skill), false)
        await assign([skill.id])
        await seen(label(lead, skill))
        await write('ترقيم')
        await seen(label(lead, skill))
        key('Enter')
        await chosen(lead, skill)
        assert.equal(await value(), 'Use $' + skill.name + ' ')
        await write('to label this item')
        await button('Send message')
        await button('Allow once')
        await complete(direct)
        const first = await entries()
        assert.equal(first.filter(e => e.approval?.toolName === 'skill').length, 1)
        assert(first.some(e => e.toolCall?.toolName === 'skill' && e.toolCall.status === 'done'))
        assert(!JSON.stringify(first).includes('DESK_ONLY_RULE'))
        assert.equal(first.find(e => e.meta?.selectedSkills)?.meta.selectedSkills[0].skillId, skill.id)
        await write('@' + specialist.handle)
        await button(specialist.name + ' · @' + specialist.handle)
        await button('Ask once')
        await write('Check the stock with $')
        await seen('Manage skills for @' + specialist.handle)
        const source = join(profile, 'count-' + token + '.md')
        writeFileSync(source, '---\nname: count-' + token + '\ndescription: Count the boxes\n---\nCOUNT_ONLY_RULE. Count 3 plus 4.')
        const [imported] = await invoke('skills:import-files', { paths: [source], assignToBotId: specialist.id })
        await seen(label(specialist, imported))
        await seen(label(lead, imported), false)
        await seen(label(lead, skill), false)
        await button('Show skills for all selected bots')
        await seen(label(lead, skill))
        await button(label(specialist, imported))
        await chosen(specialist, imported)
        await button('Review requests')
        assert(await evaluate(token => document.querySelector('[role="dialog"]').innerText.includes('Selected skills · $' + token), imported.name))
        await button('Send requests')
        await complete(combined)
        await write('/use')
        await button('Use a skill')
        await seen(label(lead, skill))
        const renamed = await invoke('skills:save', { ...input, id: skill.id, name: 'label-' + token })
        await seen(label(lead, skill), false)
        await button(label(lead, renamed))
        await chosen(lead, renamed)
        await write('Keep this draft')
        await permission('never')
        await visible('Reading skills is off')
        assert(await evaluate(() => document.querySelector('[aria-label="Send message"]').disabled))
        writeFileSync(file, JSON.stringify({ renamed, imported, specialist }))
      } else {
        const { renamed, imported, specialist } = JSON.parse(readFileSync(file, 'utf8'))
        await chosen(lead, renamed)
        await visible('Reading skills is off')
        assert((await value()).includes('Keep this draft'))
        await button(chip(lead, renamed))
        assert.equal(await value(), 'Keep this draft')
        await permission('always')
        await selectAll()
        await write('$')
        assert.equal(await value(), '$')
        await seen('Manage skills for @' + lead.handle)
        await seen(label(lead, renamed))
        await assign([])
        // A loading list also lacks the old option. Wait for the completed list.
        await seen('No assigned skills')
        await seen(label(lead, renamed), false)
        await assign([renamed.id])
        await button(label(lead, renamed))
        await chosen(lead, renamed)
        await invoke('skills:delete', { id: renamed.id })
        await visible('Remove')
        await wait('withdrawn selection blocked', () => evaluate(() =>
          document.querySelector('[aria-label="Send message"]')?.disabled && document.querySelector('main').innerText.includes('changed')))
        await button(chip(lead, renamed))
        await invoke('skills:delete', { id: imported.id })
        assert(!(await invoke('skills:list', { botId: specialist.id })).some(row => row.id === imported.id))
        await complete(direct)
        await complete(combined)
        assert.equal((await entries()).filter(e => e.meta?.selectedSkills).length, 2)
      }
      console.log('Selected skill journey passed', stage)
    } catch (error) {
      console.error(await evaluate(() => document.querySelector('main')?.innerText.slice(-1120)), await value())
      throw error
    } finally {
      debuggerApi.detach()
    }
  }
})
