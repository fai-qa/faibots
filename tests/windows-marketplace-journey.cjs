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
        // The same directory must work offline and on a new profile. A catalog
        // entry can open setup, never grant access just by browsing.
        await button('Popular', searchResults)
        await result('Figma')
        await button('View app Figma', searchResults)
        await visible('Connect directly to Figma Desktop')
        await button('Back to results')
        await wait('return to expanded list', () => evaluate(() => document.activeElement.dataset.resource === 'app:figma'))
        await button('Plugins & apps', sections)
        await wait('all local app logos', () => evaluate(() => {
          const apps = [...document.querySelectorAll('main [data-resource^="app:"]')]
          const branded = apps.filter(app => app.dataset.resource !== 'app:browser')
          return branded.length === 29 && branded.every(app => {
            const image = app.querySelector('img')
            return image?.naturalWidth > 0 && /^(data:image\/|file:)/.test(image.src)
          })
        }))
        await checkLayout()
        const resources = await evaluate(sel => [...document.querySelector(sel).querySelectorAll('[data-resource]')]
          .filter(row => /^(app|plugin):/.test(row.dataset.resource))
          .map(row => [row.dataset.resource, row.getAttribute('aria-label')]), searchResults)
        const unique = new Map(resources)
        assert.equal([...unique.keys()].filter(k => k.startsWith('app:')).length, 30)
        assert.equal([...unique.keys()].filter(k => k.startsWith('plugin:')).length, 5)
        await wait('bundled Composio logo', () => evaluate(() =>
          document.querySelector('[data-resource="plugin:composio"] img')?.naturalWidth > 0))
        // Exercise the real window-open policy without opening a browser or using
        // any personal sign-ins. No service may be contacted by browsing alone.
        const { shell } = require('electron')
        const original = shell.openExternal
        const destinations = []
        shell.openExternal = async url => { destinations.push(url) }
        const websites = new Set()
        const guides = new Set()
        try {
          for (const [key, label] of unique) {
            await button(label, searchResults)
            if (key.startsWith('plugin:')) {
              await visible('All bundles')
              await visible(label.slice('Review bundle '.length), 'main article')
            } else {
              const name = label.slice('View app '.length)
              await visible('Copy request')
              await visible(name)
              if (key === 'app:browser') await visible('Connect a separate Chrome browser')
              else {
                const home = await evaluate(name => [...document.querySelectorAll('main a')].find(a =>
                  a.innerText.trim() === 'Open ' + name)?.href, name)
                assert.match(home, /^https:\/\//, name)
                websites.add(home)
                const visit = async href => {
                  assert.deepEqual(destinations, [])
                  await evaluate(href => [...document.querySelectorAll('main a')].find(a => a.href === href).click(), href)
                  await wait('browser handoff ' + href, () => destinations.length)
                  assert.deepEqual(destinations.splice(0), [href])
                }
                await visit(home)
                if (key === 'app:google-docs') await visible('docsmcp.googleapis.com')
                if (key === 'app:stripe') await visible('mcp.stripe.com')
                if (key !== 'app:microsoft-learn') {
                  await evaluate(() => document.querySelector('main summary')?.click())
                  await visible('Set up Composio plugin')
                  const guide = await evaluate(name => [...document.querySelectorAll('main a')].find(a =>
                    a.innerText.trim() === name + ' setup guide')?.href, name)
                  assert.match(guide, /^https:\/\/docs\.composio\.dev\/toolkits\//, name)
                  guides.add(guide)
                  await visit(guide)
                  await visible(key === 'app:shopify' ? 'custom authentication' : 'Copy connection request')
                }
              }
            }
            await button('Back to results')
            await wait('focus restored for ' + key, () => evaluate(key => document.activeElement?.dataset.resource === key, key))
          }
          assert.equal(websites.size, 29)
          assert.equal(guides.size, 28)
          assert.deepEqual(destinations, [])
        } finally {
          shell.openExternal = original
        }
        await button('Filter marketplace', 'main')
        await evaluate(() => {
          const field = document.querySelector('select[aria-label="Category"]')
          field.value = 'Business'
          field.dispatchEvent(new Event('change', { bubbles: true }))
        })
        await result('HubSpot')
        await result('Google Drive', false)
        await button('Refresh marketplace', 'main')
        await wait('refresh complete', () => evaluate(() => !!document.querySelector('[aria-label="Refresh marketplace"]:enabled')))
        await result('HubSpot')
        await result('Google Drive', false)
        await button('Clear filters', 'main')
        const trigger = 'main [aria-label="Marketplace"] button[aria-haspopup="menu"]'
        const clickTrigger = async () => {
          const point = await evaluate(sel => {
            const rect = document.querySelector(sel).getBoundingClientRect()
            return { x: Math.floor(rect.x + rect.width / 2), y: Math.floor(rect.y + rect.height / 2) }
          }, trigger)
          for (const type of ['mouseDown', 'mouseUp']) {
            window.webContents.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
          }
        }
        await clickTrigger()
        await wait('Add menu opened', () => evaluate(() => !!document.querySelector('[role="menu"]')))
        await clickTrigger()
        await wait('second click dismisses Add', () => evaluate(() => !document.querySelector('[role="menu"]')))
        await button('Add', 'main [aria-label="Marketplace"]')
        await wait('menu focus', () => evaluate(() => !!document.activeElement.closest('[role="menu"]')))
        key('Tab')
        await wait('Tab dismisses menu', () => evaluate(() => !document.querySelector('[role="menu"]')))
        await button('Manage', 'main [aria-label="Marketplace"]')
        await button('Your connections', '[role="menu"]')
        await wait('saved connections', () => evaluate(() =>
          document.querySelector('[aria-label="Connection views"] [aria-pressed="true"]')?.textContent.includes('Your connections')))
        await button('Back to results')
        await button('Add', 'main [aria-label="Marketplace"]')
        await button('Add MCP server', '[role="menu"]')
        await visible('Connect an MCP server')
        await button('Back to results')
        await button('Add', 'main [aria-label="Marketplace"]')
        await button('Import a plugin bundle', '[role="menu"]')
        await visible('Import JSON file', 'details[open] [aria-label="Import plugin bundle"]')
        await button('Back to results')
        assert.deepEqual(await invoke('mcp:list'), [])
        assert.deepEqual(await invoke('plugins:list'), [])
        // Reach the separate plugin from an app. Review, install and remove it
        // without activating the external service or granting any account access.
        await button('View app Slack', searchResults)
        await button('Set up Composio plugin')
        await visible('https://connect.composio.dev/mcp', 'article[aria-label="Composio"]')
        const approve = async label => {
          const panel = '[aria-label="Bundle change preview"]'
          await wait('review ' + label, () => evaluate(sel => {
            const checkbox = document.querySelector(sel + ' input[type="checkbox"]:enabled')
            if (!checkbox) return false
            checkbox.click()
            return true
          }, panel))
          await button(label, panel)
          await wait('preview done', () => evaluate(sel => !document.querySelector(sel), panel))
        }
        await button('Review bundle', 'article[aria-label="Composio"]')
        await approve('Install bundle')
        await visible('Composio installed')
        const [saved] = await invoke('mcp:list')
        assert.equal(saved.server.url, 'https://connect.composio.dev/mcp')
        assert.equal(saved.server.authMode, 'oauth')
        assert.match(saved.server.customInstructions, /Ask before connecting an account/)
        assert.equal(saved.server.enabled, false)
        await button('Manage connection', '[aria-label="Installed plugin bundles"]')
        await button('Review bundle')
        await visible('Review activation')
        await button('Review removal')
        await approve('Remove bundle')
        await visible('Composio removed')
        await button('Back to Slack')
        await visible('Slack setup')
        await visible('Copy connection request')
        assert.deepEqual(await invoke('mcp:list'), [])
        assert.deepEqual(await invoke('plugins:list'), [])
        await button('Back to results')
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
