// Build first, then run: node tests/windows-business-ui.cjs
// Production Electron/IPC in a disposable profile. The model is a loopback fixture,
// not an external account. No connector is enabled and no browser sign-in is opened.
const assert = require('node:assert/strict')
const { useProfile, finishSmoke, runElectron } = require('./fixtures/windows-electron.cjs')
const { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')

const root = resolve(__dirname, '..')
const modelId = 'business-ui-fixture'
const summaryText = 'Fixture summary: approve the launch checklist; Maya owns the next review.'
const userText = 'Review the fictional launch checklist. Maya owns the next review.'
const privateFields = [
  '**API key**: SYNTHETIC_ONLY', '', '| Field | Value |', '| --- | --- |', '|password|SYNTHETIC_ONLY|',
  '|**API key**:SYNTHETIC_ONLY|Retained|', '', '|Team|Password|', '|---|---|',
  '|East|SYNTHETIC_ONLY|', '|-|-|', '|West|SYNTHETIC_ONLY|',
  '', 'password =', 'SYNTHETIC_ONLY|SYNTHETIC_ONLY | KeepProse',
  '', 'Field|Result', '---|---', '**API key** =', 'SYNTHETIC_ONLY|KeepCell',
  '| Service | password =', '| PublicLabel | "SYNTHETIC_ONLY|SYNTHETIC_ONLY" |'
].join('\n')
const replyText = 'The fictional checklist is ready for review. api_key=fixture-private-value\n\n' + privateFields
const draftText = 'UNSENT_DRAFT_KEEP_ME: ask about the launch date.'
const storageKey = 'faibots.ui.v1'

async function until(check, description, timeout = 20_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const result = await check()
    if (result) return result
    await delay(70)
  }
  throw new Error('Timed out: ' + description)
}

async function startFixture() {
  const requests = []
  const errors = []
  const server = createServer(async (request, response) => {
    try {
      if (request.method === 'GET' && request.url === '/fixture-count') {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ requests: requests.length }))
        return
      }
      if (request.method === 'GET' && request.url === '/v1/models') {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify({ data: [{ id: modelId, object: 'model' }] }))
        return
      }
      assert.equal(request.method, 'POST')
      assert.equal(request.url, '/v1/chat/completions')
      let body = ''
      for await (const chunk of request) body += chunk
      const input = JSON.parse(body)
      requests.push(input)
      const last = input.messages.findLast(message => message.role === 'user')
      const prompt = typeof last?.content === 'string' ? last.content : (last?.content ?? []).map(part => part.text ?? '').join('\n')
      assert.match(prompt, /Draft a concise summary of the selected conversation/)
      assert.match(prompt, /fictional checklist is ready/)
      assert.doesNotMatch(prompt, /UNSENT_DRAFT_KEEP_ME|INTERNAL_TOOL_ONLY|HIDDEN_METADATA_ONLY|fixture-private-value|SYSTEM_EVENT_ONLY|SYNTHETIC_ONLY/)
      assert.match(prompt, /\[credential removed\]/)
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const [delta, finish_reason] of [[{ role: 'assistant', content: summaryText }, null], [{}, 'stop']]) {
        response.write(`data: ${JSON.stringify({ id: 'business-ui-summary', object: 'chat.completion.chunk', created: 0, model: modelId, choices: [{ index: 0, delta, finish_reason }] })}\n\n`)
      }
      response.end('data: [DONE]\n\n')
    } catch (error) {
      errors.push(String(error))
      response.writeHead(400)
      response.end(String(error))
    }
  })
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done))
  return { server, requests, errors, origin: `http://127.0.0.1:${server.address().port}` }
}

function runDesktop() {
  const { app, dialog, shell } = require('electron')
  const [mode, profile, origin] = process.argv.slice(-3)
  assert(process.argv.includes(`--user-data-dir=${profile}`), 'Disposable profile must be explicit')
  assert(profile.startsWith(join(tmpdir(), 'faibots-business-ui-')), 'Refuse a non-fixture profile')
  useProfile(app, profile)
  app.setAsDefaultProtocolClient = () => { throw new Error('Fixture must not register a protocol') }
  shell.openExternal = async () => { throw new Error('Fixture must not open account sign-in') }
  const attachment = join(profile, 'unsent-attachment.txt')
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [attachment] })
  delete process.env.ELECTRON_RENDERER_URL
  app.once('browser-window-created', (_event, win) => {
    const view = win.webContents
    const receipt = { mode, productionRenderer: true, disposableProfile: true, externalAccountsUsed: false }
    const evaluate = async code => {
      try { return await view.executeJavaScript(code) }
      catch (error) { throw new Error(`Renderer check failed: ${code.slice(0, 160)}\n${error}`) }
    }
    const query = selector => `document.querySelector(${JSON.stringify(selector)})`
    const invoke = (channel, args) => evaluate(`window.faibots.invoke(${JSON.stringify(channel)},${JSON.stringify(args)})`)
    const exists = selector => evaluate(`Boolean(${query(selector)})`)
    const clickSelector = async selector => {
      await until(() => exists(selector), selector)
      await evaluate(`${query(selector)}.click()`)
    }
    const click = async (text, scope = 'document') => {
      const target = `[...${scope}.querySelectorAll('button')].find(button=>button.textContent.trim()===${JSON.stringify(text)}&&!button.disabled)`
      await until(() => evaluate(`Boolean(${target})`), text)
      await evaluate(`${target}.click()`)
    }
    const fill = async (selector, text) => {
      await until(() => exists(selector), selector)
      await evaluate(`${query(selector)}.focus();${query(selector)}.select()`)
      await view.insertText(text)
    }
    const key = async (key, code, windowsVirtualKeyCode, modifiers = 0) => {
      for (const type of ['rawKeyDown', 'keyUp']) await view.debugger.sendCommand('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers })
    }
    const readStored = () => evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})||'{}')`)
    const requestCount = async () => (await (await fetch(origin + '/fixture-count')).json()).requests
    const share = () => clickSelector('button[aria-label="Summary & share"]')
    const shareDialog = query('[role="dialog"]')
    const closeShare = () => clickSelector('[role="dialog"] button[aria-label="Close"]')
    view.once('did-finish-load', async () => {
      try {
        await until(() => exists('main textarea[aria-label="Message fai"]'), 'native app startup')
        view.debugger.attach('1.3')
        if (mode === 'restart') {
          const proof = JSON.parse(readFileSync(join(profile, 'business-ui-initial.json'), 'utf8'))
          assert.equal(await evaluate(`${query('[data-sidebar-toggle]')}.getAttribute('aria-expanded')`), 'false', 'Collapse preference must survive a real process restart')
          assert.deepEqual((await readStored()).drafts[proof.conversationId], proof.draft, 'Unsent text, attachment and reply target must survive restart')
          await clickSelector('[data-sidebar-toggle]')
          await until(() => evaluate(`${query('[data-sidebar-toggle]')}.getAttribute('aria-expanded')==='true'`), 'reopened sidebar after restart')
          assert.equal(await requestCount(), 1, 'Restart must not send another summary')
          receipt.sidebarRestart = true
          receipt.draftRestart = true
        } else {
          // Native keyboard navigation uses the same window listeners as a real key press.
          await clickSelector('[data-sidebar-toggle]')
          await until(() => evaluate(`${query('[data-sidebar-toggle]')}.getAttribute('aria-expanded')==='false'`), 'sidebar collapsed')
          await key('b', 'KeyB', 66, 2)
          await until(() => evaluate(`${query('[data-sidebar-toggle]')}.getAttribute('aria-expanded')==='true'`), 'Ctrl+B reopened sidebar')
          const project = await invoke('projects:create', { name: 'Business UI fixture' })
          assert(project.id)
          // Fixture setup uses IPC directly; normal UI creation also refreshes the project list.
          const projectsLoaded = new Promise(done => view.once('did-finish-load', done))
          view.reload()
          await projectsLoaded
          await click('Business UI fixture')
          await key('b', 'KeyB', 66, 2)
          await until(() => evaluate(`${query('[data-sidebar-toggle]')}.getAttribute('aria-expanded')==='false'`), 'project sidebar collapsed')
          await clickSelector('[data-sidebar-toggle]')
          await clickSelector('[aria-label="Open fai"]')
          receipt.sidebarHomeProjectChat = true

          await clickSelector('button[aria-label="Settings"]')
          await until(() => exists('main section[aria-label="faibots settings"]'), 'settings page in app shell')
          assert.equal(await exists('[aria-modal="true"]'), false)
          await fill('input[aria-label="Search settings"]', 'unknown-setting')
          await key('Escape', 'Escape', 27)
          await until(() => evaluate(`${query('input[aria-label="Search settings"]')}?.value===''`), 'Escape clears the search')
          await fill('input[aria-label="Search settings"]', 'gmail')
          assert.equal(await evaluate(`document.querySelectorAll('nav[aria-label="Settings sections"] button').length`), 1)
          await click('Apps & connections')
          await until(() => exists('input[aria-label="Search apps"]'), 'discover apps')
          await click('Documents')
          assert.deepEqual(await evaluate(`[...document.querySelectorAll('button[aria-label^="Explore "]')].map(button=>button.getAttribute('aria-label'))`),
            ['Explore Google Drive', 'Explore Google Sheets', 'Explore Google Slides', 'Explore Notion',
              'Explore Google Docs', 'Explore Microsoft OneDrive', 'Explore Microsoft Excel', 'Explore Dropbox'])
          await fill('input[aria-label="Search apps"]', 'notion')
          assert.equal(await evaluate(`document.querySelectorAll('button[aria-label^="Explore "]').length`), 1)
          assert(await evaluate(`Boolean(document.querySelector('button[aria-label="Explore Notion"] img'))`), 'Notion should show its app icon')
          await clickSelector('button[aria-label="Explore Notion"]')
          assert(await evaluate("document.body.innerText.includes('Connect directly to Notion') && document.body.innerText.includes('mcp.notion.com')"), 'Notion should offer its direct MCP endpoint')
          assert(await evaluate("document.body.textContent.includes('does not mean Gmail, Slack or another app is authorized')"), 'Composio setup must distinguish connector readiness from service authorization')
          await click('All apps')
          await fill('input[aria-label="Search apps"]', 'Google Sheets')
          await clickSelector('button[aria-label="Explore Google Sheets"]')
          assert(await evaluate("document.body.textContent.includes('read the range I choose')"), 'Google Sheets opens its read-first setup guide')
          assert.deepEqual(await invoke('mcp:list'), [], 'Exploring setup guides must leave the connection list empty')
          await click('All apps')
          await fill('input[aria-label="Search apps"]', 'no-such-fixture-app')
          await until(() => evaluate("document.body.textContent.includes('No apps match this search')"), 'search empty state')
          await click('Show all apps')
          const customBrowser = await invoke('mcp:save', { name: 'Browser', transport: 'http', url: 'http://127.0.0.1:1/custom',
            enabled: false, disabledTools: [], customInstructions: '' })
          await clickSelector('button[aria-label="Explore Browser"]')
          await click('Add Browser')
          const rows = await until(async () => {
            const rows = await invoke('mcp:list')
            return rows.some(row => row.server.name === 'Playwright Browser') && rows
          }, 'saved local browser connector')
          const browser = rows.find(row => row.server.name === 'Playwright Browser')
          assert.deepEqual(rows.find(row => row.server.id === customBrowser.id).server, customBrowser, 'A custom Browser keeps its own settings')
          assert.equal(browser.server.enabled, false, 'Discovery must save the connector off')
          assert.equal(browser.status.state, 'stopped', 'Adding a guide must not launch its command')
          assert.deepEqual(browser.server.args, ['-y', '@playwright/mcp@0.0.83', '--isolated'])
          await until(() => evaluate("document.body.innerText.includes('Browser added · Off')"), 'discovery shows the saved Browser is off')
          await click('Review bot access')
          await until(() => exists('[aria-label="Every enabled connector"]'), 'chosen bot connector permissions')
          assert.equal(await requestCount(), 0, 'Settings browsing must not call a model')
          await until(() => exists('textarea[aria-label="Message fai"]'), 'bot access opens the chosen conversation')
          await key(',', 'Comma', 188, 2)
          await until(() => evaluate(`${query('#settings-heading')}?.textContent==='Apps & connections'`), 'shortcut opens the last settings section')
          await key('Escape', 'Escape', 27)
          await until(() => exists('textarea[aria-label="Message fai"]'), 'Escape leaves settings')
          receipt.settings = { search: true, categories: true, detail: true, emptyState: true, newConnectorOff: true,
            browserIsolated: true, customBrowserPreserved: true, browserBotAccess: true }

          const chief = (await invoke('bots:list')).find(bot => bot.isPrimary)
          const conv = await invoke('conv:open-dm', { botId: chief.id })
          const { DatabaseSync } = require('node:sqlite')
          const db = new DatabaseSync(join(profile, 'faibots.db'))
          const insert = db.prepare('insert into entries (id,conversation_id,seq,kind,author,text,attachments,tool_call,meta,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)')
          const seed = (seq, kind, author, text, extra = {}) => insert.run(`business-fixture-${seq}`, conv.id, seq, kind, JSON.stringify(author), text, JSON.stringify(extra.attachments ?? []), extra.tool ? JSON.stringify(extra.tool) : null, JSON.stringify(extra.meta ?? {}), Date.now(), Date.now())
          seed(1, 'message', { kind: 'user' }, userText)
          seed(2, 'message', { kind: 'bot', botId: chief.id }, replyText, { meta: { privateFixture: 'HIDDEN_METADATA_ONLY' }, attachments: [{ id: 'hidden', name: 'ATTACHMENT_ONLY.txt', path: attachment, mimeType: 'text/plain', sizeBytes: 5 }] })
          seed(3, 'tool-call', { kind: 'bot', botId: chief.id }, 'INTERNAL_TOOL_ONLY', { tool: { callId: 'fixture-tool', toolName: 'read_file', title: 'Fixture tool', input: { path: attachment }, resultText: 'INTERNAL_TOOL_ONLY', status: 'done' } })
          seed(4, 'event', { kind: 'system' }, 'SYSTEM_EVENT_ONLY')
          db.close()
          const loaded = new Promise(done => view.once('did-finish-load', done))
          view.reload()
          await loaded
          await until(() => exists('#entry-business-fixture-2'), 'seeded visible messages')
          await clickSelector('#entry-business-fixture-2 button[aria-label="Export reply"]')
          const replySelector = 'textarea[aria-label="Reply to export"]'
          await until(() => exists(replySelector), 'offline reply review without a provider')
          const preview = await evaluate(`${query(replySelector)}.value`)
          assert.match(preview, /\[credential removed\]/)
          assert.doesNotMatch(preview, /SYNTHETIC_ONLY|fixture-private-value/)
          await fill(replySelector, '# Team review\n\nDelivery rate 98%.  \nراجع Doha Q4 — 98%، ثم اكتب ملخصًا\n\nEdited agenda. api_key=fixture-private-value\n\n~~Reject budget~~ Approve budget\n\n| Region | Orders |\n| --- | --- |\n| Doha | 57 |\n\n' + privateFields)
          await require('./fixtures/office-export.cjs').verifyFiles({
            view, evaluate, dir: profile, click: name => click(name, shareDialog)
          }, 'offline-reply', ['Edited agenda', 'Doha', '57', 'credential removed', '[deleted Reject budget]', 'Approve budget', 'Retained', 'West', 'KeepProse', 'KeepCell', 'PublicLabel'],
          /INTERNAL_TOOL_ONLY|SYSTEM_EVENT_ONLY|HIDDEN_METADATA_ONLY|ATTACHMENT_ONLY|fixture-private-value|UNSENT_DRAFT_KEEP_ME|fictional checklist|SYNTHETIC_ONLY/)
          require('./fixtures/office-export.cjs').verifyBilingual(profile, 'offline-reply')
          assert.equal(await requestCount(), 0, 'Export must work before connecting a provider')
          await closeShare()
          receipt.offlineReply = { edited: true, word: true, excel: true, slides: true, pdf: true }
          await share()
          await until(() => exists('input[aria-label="Include message 2 from fai"]'), 'share snapshot')
          assert(await evaluate(`[...${shareDialog}.querySelectorAll('button')].find(button=>button.textContent==='Summarize in chat').disabled`), 'Unconfigured model must not send')
          await closeShare()

          const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Local UI fixture', baseUrl: origin + '/v1', defaultModelId: modelId, enabled: true })
          await invoke('bots:update', { id: chief.id, patch: { model: { providerId: provider.id, modelId } } })
          await invoke('settings:update', { workspaceRoot: join(profile, 'workspaces') })
          await fill('textarea[aria-label="Message fai"]', draftText)
          await clickSelector('button[aria-label="Attach files"]')
          await clickSelector('#entry-business-fixture-2 button[aria-label="Reply"]')
          const draft = await until(async () => {
            const draft = (await readStored()).drafts?.[conv.id]
            return draft?.replyToId === 'business-fixture-2' && draft.attachmentPaths.length === 1 && draft
          }, 'persisted unsent composer draft')
          assert.equal(draft.text, draftText)
          assert.deepEqual(draft.attachmentPaths, [attachment])
          await share()
          await until(() => exists('input[aria-label="Include message 2 from fai"]'), 'share loaded with model')
          await delay(250)
          assert.equal(await requestCount(), 0, 'Opening Summary & share must not call the model')
          await click('Clear selection', shareDialog)
          await clickSelector('input[aria-label="Include message 2 from fai"]')
          await click('Summarize in chat', shareDialog)
          const entries = await until(async () => {
            const { entries } = await invoke('conv:entries', { conversationId: conv.id })
            return entries.some(entry => entry.text === summaryText && !entry.isStreaming) && entries
          }, 'actual local model summary')
          assert.equal(await requestCount(), 1, 'One click sends exactly one model request')
          assert.equal(entries.filter(entry => entry.author.kind === 'user' && entry.text.startsWith('Draft a concise summary')).length, 1)
          const summaryRequest = entries.find(entry => entry.text.startsWith('Draft a concise summary'))
          assert.deepEqual(summaryRequest.attachments, [])
          assert.equal(summaryRequest.replyToId, undefined)
          assert.deepEqual((await readStored()).drafts[conv.id], draft, 'Summary sending must preserve the full unsent draft')
          assert.equal(await evaluate(`${query('textarea[aria-label="Message fai"]')}.value`), draftText)
          receipt.summary = { explicitModelCall: true, noCallOnOpen: true, noCallWithoutModel: true, draftTextAttachmentReplyPreserved: true }

          await share()
          await until(() => exists('input[aria-label="Include message 2 from fai"]'), 'review snapshot after summary')
          await click('Clear selection', shareDialog)
          await clickSelector('input[aria-label="Include message 1 from You"]')
          await clickSelector('input[aria-label="Include message 2 from fai"]')
          await click('Review 2 messages', shareDialog)
          const shareText = await evaluate(`${query('textarea[aria-label="Share draft"]')}.value`)
          assert.match(shareText, /fictional launch checklist/)
          assert.match(shareText, /\[credential removed\]/)
          assert.doesNotMatch(shareText, /INTERNAL_TOOL_ONLY|SYSTEM_EVENT_ONLY|HIDDEN_METADATA_ONLY|ATTACHMENT_ONLY|fixture-private-value|UNSENT_DRAFT_KEEP_ME|SYNTHETIC_ONLY/)
          assert.equal(await exists('[role="dialog"] img'), false, 'Text review must not render message HTML')
          const exportPath = join(profile, 'reviewed-share.md')
          const downloaded = new Promise((done, fail) => view.session.once('will-download', (_event, item) => {
            item.setSavePath(exportPath)
            item.once('done', (_event, state) => state === 'completed' ? done() : fail(new Error('Markdown download: ' + state)))
          }))
          await click('Save Markdown', shareDialog)
          await Promise.race([downloaded, delay(15_000).then(() => { throw new Error('Markdown download timed out') })])
          assert.equal(readFileSync(exportPath, 'utf8'), shareText, 'The actual downloaded file must match the reviewed text')
          assert.equal(await requestCount(), 1, 'Local review/export must not call the model again')
          await closeShare()
          receipt.share = { selectedMessages: true, credentialMasking: true, toolsMetadataAttachmentsOmitted: true, actualMarkdownDownload: true }

          // Narrow drawer is temporary and returns keyboard focus to its toggle.
          const preference = (await readStored()).compactSidebar
          assert.equal(typeof preference, 'boolean', 'Desktop preference must be persisted before the resize check')
          await require('./fixtures/keyboard-navigation.cjs').verifyKeyboardNavigation({ win, evaluate, key, until, click, clickSelector, invoke })
          receipt.keyboardInspector = { visibleFocus: true, escape: true, arrowTabs: true, arrowRadios: true }
          win.setMinimumSize(400, 400)
          win.setSize(680, 720)
          await until(() => evaluate(`innerWidth<760&&${query('[data-sidebar-toggle]')}.getAttribute('aria-expanded')==='false'`), 'rendered narrow sidebar')
          await clickSelector('button[aria-label="Settings"]')
          await until(() => exists('main section[aria-label="faibots settings"]'), 'narrow settings page')
          assert(await evaluate("document.documentElement.scrollWidth <= innerWidth"))
          await click('General', 'document.querySelector(\'nav[aria-label="Settings sections"]\')')
          await until(() => evaluate(`${query('#settings-heading')}?.textContent==='General'`), 'narrow section navigation')
          await clickSelector('button[aria-label="Close settings"]')
          await clickSelector('[data-sidebar-toggle]')
          await until(() => exists('[role="dialog"][aria-label="Navigation"]'), 'narrow sidebar drawer')
          await key('Tab', 'Tab', 9)
          assert(await evaluate("Boolean(document.activeElement.closest('[role=dialog][aria-label=Navigation]'))"), 'Drawer must contain keyboard focus')
          await key('Escape', 'Escape', 27)
          await until(() => evaluate("!document.querySelector('[role=dialog][aria-label=Navigation]')&&document.activeElement.hasAttribute('data-sidebar-toggle')"), 'drawer Escape and restored focus')
          assert.equal((await readStored()).compactSidebar, preference)
          win.setSize(1280, 820)
          // Native geometry changes before React commits its resize state. Wait for
          // the desktop UI too, so a stale narrow rail cannot skip the collapse click.
          await until(() => evaluate(`innerWidth>=760&&${query('[data-sidebar-toggle]')}.getAttribute('aria-expanded')===${JSON.stringify(String(!preference))}`), 'desktop sidebar restored from its preference')
          if (!preference) await clickSelector('[data-sidebar-toggle]')
          await until(() => evaluate(`${query('[data-sidebar-toggle]')}.getAttribute('aria-expanded')==='false'`), 'desktop sidebar visibly collapsed')
          await until(async () => (await readStored()).compactSidebar === true, 'saved collapsed preference')
          receipt.narrowDrawer = { focusContained: true, escape: true, focusRestored: true, desktopPreferencePreserved: true }
          receipt.conversationId = conv.id
          receipt.draft = draft
        }
        writeFileSync(join(profile, `business-ui-${mode}.json`), JSON.stringify(receipt, null, 2))
        console.log(`Native business UI ${mode}: passed.`)
        view.debugger.detach()
        finishSmoke(app)
      } catch (error) {
        try {
          writeFileSync(join(profile, 'business-ui-failure.png'), (await view.capturePage()).toPNG())
          writeFileSync(join(profile, 'business-ui-failure.json'), JSON.stringify({ error: String(error), receipt,
            sidebar: await evaluate(`({ width: innerWidth, expanded: ${query('[data-sidebar-toggle]')}?.getAttribute('aria-expanded'), stored: JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)})||'{}').compactSidebar })`),
            text: await evaluate('document.body.innerText') }, null, 2))
        } catch { /* Keep the assertion failure. */ }
        console.error(error)
        app.exit(1)
      }
    })
  })
  import(pathToFileURL(join(root, 'out/main/index.js')).href).catch(error => { console.error(error); app.exit(1) })
}

async function runSmoke() {
  assert.equal(process.platform, 'win32')
  assert(existsSync(join(root, 'out/main/index.js')), 'Run npm run build first.')
  const profile = mkdtempSync(join(tmpdir(), 'faibots-business-ui-'))
  mkdirSync(join(profile, 'workspaces'))
  writeFileSync(join(profile, 'unsent-attachment.txt'), 'Unsent fictional attachment. Do not send with the summary.')
  const fixture = await startFixture()
  try {
    for (const mode of ['initial', 'restart']) {
      await runElectron(__filename, profile, [mode, profile, fixture.origin], { stage: mode, timeout: 100_000 })
    }
    assert.deepEqual(fixture.errors, [], 'Loopback model rejected the summary request')
    assert.equal(fixture.requests.length, 1)
    console.log(JSON.stringify({ status: 'passed', profile, modelRequests: fixture.requests.length, checks: ['sidebar routes and restart', 'settings search and app discovery', 'default-off connector', 'offline Word, Excel, PowerPoint and PDF', 'explicit native summary', 'unsent draft preservation', 'local Markdown export', 'narrow drawer keyboard focus'] }, null, 2))
  } finally {
    fixture.server.closeAllConnections()
    fixture.server.close()
  }
}

if (process.versions.electron) runDesktop()
else runSmoke().catch(error => { console.error(error); process.exitCode = 1 })
