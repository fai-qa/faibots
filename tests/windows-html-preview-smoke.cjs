// Exercise generated HTML in the actual production Electron renderer, using only a disposable profile.
const assert = require('node:assert/strict')
const { useProfile, finishSmoke, runElectron } = require('./fixtures/windows-electron.cjs')
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { DatabaseSync } = require('node:sqlite')
const { tmpdir } = require('node:os')
const { join, resolve, dirname, basename } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')
const { personalizeForCoding, approvePreviewSteps } = require('./fixtures/workspace-personalization.cjs')

const root = resolve(__dirname, '..')
const modelId = 'html-preview-fixture'
const question = 'Build the fictional preview isolation example.'

function documentHtml(probeUrl) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fictional page</title>
<style>body{background:rgb(22,34,51);color:white;font:20px sans-serif}#count{font-weight:bold}</style></head><body>
<h1>Fictional HTML output</h1><p id="count">0</p><button id="increment">Add one</button>
<button id="navigate">Try frame navigation</button><button id="popup">Try popup</button>
<button id="top">Try top navigation</button><form action="${probeUrl}/form"><button id="form">Submit form</button></form>
<a id="link" href="${probeUrl}/link">External link</a>
<img src="${probeUrl}/image"><iframe src="${probeUrl}/nested"></iframe><script src="${probeUrl}/script"></script>
<script>
const checks={node:typeof require,process:typeof process,bridge:typeof window.faibots};
try{parent.document.body;checks.parent='readable'}catch{checks.parent='blocked'}
try{localStorage.setItem('probe','1');checks.storage='writable'}catch{checks.storage='blocked'}
document.documentElement.dataset.probe=JSON.stringify(checks);
document.documentElement.dataset.inline='ran';
document.getElementById('increment').onclick=()=>{document.getElementById('count').textContent=String(Number(document.getElementById('count').textContent)+1)};
document.getElementById('navigate').onclick=()=>location.href='${probeUrl}/navigate';
document.getElementById('popup').onclick=()=>window.open('${probeUrl}/popup');
document.getElementById('top').onclick=()=>{try{top.location.href='${probeUrl}/top'}catch{}};
fetch('${probeUrl}/fetch').catch(()=>{});
try{navigator.sendBeacon('${probeUrl}/beacon','fictional')}catch{}
<\/script></body></html>`
}

async function fixture() {
  const forbiddenRequests = []
  const reads = []
  let html
  const server = createServer(async (req, res) => {
    if (req.url.startsWith('/probe/')) {
      forbiddenRequests.push(req.url)
      res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' })
      res.end('Unexpected preview request')
      return
    }
    if (req.url === '/v1/models') {
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ object: 'list', data: [{ id: modelId, object: 'model' }] }))
      return
    }
    if (req.url !== '/v1/chat/completions') { res.writeHead(404); res.end(); return }
    let body = ''; for await (const chunk of req) body += chunk
    const messages = JSON.parse(body).messages
    const lastUser = messages.findLastIndex(message => message.role === 'user')
    const requestText = JSON.stringify(messages[lastUser]?.content ?? '')
    const fileOutput = requestText.includes('file snapshot')
    const revised = requestText.includes('second file snapshot')
    const outputs = messages.slice(lastUser + 1).filter(message => message.role === 'tool')
    const toolResults = outputs.length
    if (fileOutput && (toolResults === 1 || toolResults === 3)) reads.push(outputs.at(-1).content)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const reply = 'Here is the fictional working page.\n\n```html\n' + html + '\n```'
    // Check the same file before and after each approved write. The first read
    // is a genuine miss and must not block the subsequent read in this chat.
    const tool = toolResults === 1 ? { name: 'write_file', arguments: JSON.stringify({ path: 'index.html', content: revised ? html.replace('Fictional HTML output', 'Revised HTML output') : html }) }
      : { name: toolResults === 3 ? 'preview_html' : 'read_file', arguments: JSON.stringify({ path: 'index.html' }) }
    const deltas = fileOutput && toolResults < 4
      ? [[{ role: 'assistant', tool_calls: [{ index: 0, id: 'file-tool-' + toolResults, type: 'function', function: tool }] }, null], [{}, 'tool_calls']]
      : [[{ role: 'assistant', content: fileOutput ? 'The file snapshot is ready.' : reply }, null], [{}, 'stop']]
    for (const [delta, finish_reason] of deltas) {
      res.write('data: ' + JSON.stringify({ id: 'html-fixture', object: 'chat.completion.chunk', created: 0, model: modelId,
        choices: [{ index: 0, delta, finish_reason }] }) + '\n\n')
    }
    res.end('data: [DONE]\n\n')
  })
  await new Promise((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done))
  const base = `http://127.0.0.1:${server.address().port}`
  html = documentHtml(base + '/probe')
  return { server, base, html, forbiddenRequests, reads }
}

async function until(check, description, timeout = 20_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const result = await check()
    if (result) return result
    await delay(100)
  }
  throw new Error('Timed out: ' + description)
}

function runDesktop() {
  const electron = require('electron')
  const { app } = electron
  const [profile, base] = process.argv.slice(-2)
  const external = []
  electron.shell.openExternal = async url => { external.push(url) }
  useProfile(app, profile)
  delete process.env.ELECTRON_RENDERER_URL
  let mainStarted = false
  app.on('browser-window-created', (_event, win) => {
    if (mainStarted) return
    mainStarted = true
    win.webContents.once('did-finish-load', async () => {
      const evaluate = code => win.webContents.executeJavaScript(code)
      const invoke = (channel, args) => evaluate(`window.faibots.invoke(${JSON.stringify(channel)},${JSON.stringify(args)})`)
      const click = async label => {
        const selector = `[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(label)}&&!e.disabled)`
        await until(() => evaluate(`Boolean(${selector})`), label)
        await evaluate(`${selector}.click()`)
      }
      try {
        await until(() => evaluate('Boolean(window.faibots)'), 'preload')
        const workspace = join(profile, 'workspaces')
        assert.equal((await invoke('settings:get')).workspaceRoot, workspace, 'Only write inside the test profile')
        const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'HTML fixture',
          baseUrl: base + '/v1', defaultModelId: modelId, enabled: true })
        const chief = (await invoke('bots:list')).find(bot => bot.isPrimary)
        await invoke('bots:update', { id: chief.id, patch: { model: { providerId: provider.id, modelId } } })
        const conversation = await invoke('conv:open-dm', { botId: chief.id })
        await invoke('conv:send', { conversationId: conversation.id, text: question, clientNonce: 'html-preview-check',
          mentions: [], mentionsEveryone: false, attachmentPaths: [] })
        await until(async () => (await invoke('conv:entries', { conversationId: conversation.id })).entries.some(
          entry => entry.kind === 'message' && entry.author.kind === 'bot' && !entry.isStreaming && entry.text.includes('```html')
        ), 'complete fixture reply')
        await click('Preview HTML')
        let frame = await until(() => win.webContents.mainFrame.frames.find(f => f.url.startsWith('faibots-preview:')), 'preview frame')
        await until(() => frame.executeJavaScript("document.documentElement.dataset.inline==='ran'"), 'inline script')
        const probe = await frame.executeJavaScript('JSON.parse(document.documentElement.dataset.probe)')
        assert.deepEqual(probe, { node: 'undefined', process: 'undefined', bridge: 'undefined', parent: 'blocked', storage: 'blocked' })
        assert.equal(await frame.executeJavaScript('getComputedStyle(document.body).backgroundColor'), 'rgb(22, 34, 51)')
        assert.equal(await evaluate("document.querySelector('iframe').getAttribute('sandbox')"), 'allow-scripts')
        await frame.executeJavaScript("document.getElementById('increment').click()")
        assert.equal(await frame.executeJavaScript("document.getElementById('count').textContent"), '1')
        const nativeUrl = frame.url
        const hostUrl = win.webContents.getURL()
        for (const id of ['popup', 'top', 'form']) {
          await frame.executeJavaScript(`document.getElementById(${JSON.stringify(id)}).click()`)
          await delay(120)
          assert.equal(frame.url, nativeUrl, id + ' escaped the preview document')
          assert.equal(win.webContents.getURL(), hostUrl, id + ' navigated the application')
        }
        // Chromium may replace a blocked navigation with its CSP error document before the
        // will-frame-navigate event. The security invariant is no request and no host navigation.
        for (const id of ['link', 'navigate']) {
          await frame.executeJavaScript(`document.getElementById(${JSON.stringify(id)}).click()`)
          await delay(120)
          assert.equal(win.webContents.getURL(), hostUrl, id + ' navigated the application')
          const previousFrame = frame
          await click('Restart')
          frame = await until(() => win.webContents.mainFrame.frames.find(f => f !== previousFrame && f.url.startsWith('faibots-preview:')), 'restarted preview frame')
          await until(() => frame.executeJavaScript("document.documentElement.dataset.inline==='ran'"), 'restarted inline script')
          assert.equal(await frame.executeJavaScript("document.getElementById('count').textContent"), '0')
        }
        assert.deepEqual(external, [], 'Preview content opened an external browser')
        const desktopWidth = await evaluate("document.querySelector('iframe').getBoundingClientRect().width")
        await click('Mobile')
        const mobileWidth = await evaluate("document.querySelector('iframe').getBoundingClientRect().width")
        assert(mobileWidth < desktopWidth && mobileWidth <= 390, 'Mobile width did not constrain the preview')
        await click('Code')
        assert(await evaluate("document.querySelector('[role=dialog]').textContent.includes('Fictional HTML output')"), 'Code view lost the source')
        await click('Preview')
        await until(() => win.webContents.mainFrame.frames.some(f => f.url.startsWith('faibots-preview:')), 'return to preview')
        const saved = join(profile, 'saved-page.html')
        const downloaded = new Promise((done, fail) => {
          win.webContents.session.once('will-download', (_event, item) => {
            item.setSavePath(saved)
            item.once('done', (_e, state) => state === 'completed' ? done() : fail(new Error('Download: ' + state)))
          })
        })
        await click('Save HTML')
        await Promise.race([downloaded, delay(5000).then(() => { throw new Error('HTML download timed out') })])
        assert.equal(readFileSync(saved, 'utf8').trimEnd(), documentHtml(base + '/probe'))
        await evaluate("document.querySelector('[role=dialog] button[aria-label=Close]').click()")
        await until(() => evaluate("!document.querySelector('[role=dialog]')"), 'preview close')
        assert.equal(await evaluate("document.querySelectorAll('iframe').length"), 0)
        // The real tool pipeline writes a file, publishes immutable bytes, then revises it.
        await personalizeForCoding(win, chief.id, profile)
        for (const version of ['first', 'second']) {
          await invoke('conv:send', { conversationId: conversation.id, text: `Build the ${version} file snapshot.`, clientNonce: 'html-file-' + version,
            mentions: [], mentionsEveryone: false, attachmentPaths: [] })
          await approvePreviewSteps(win.webContents, conversation.id)
          await until(async () => (await invoke('conv:entries', { conversationId: conversation.id })).entries.filter(entry => entry.toolCall?.htmlPreview).length === (version === 'first' ? 1 : 2), version + ' file snapshot')
          await until(async () => (await invoke('conv:entries', { conversationId: conversation.id })).entries.filter(entry => entry.kind === 'message' && entry.author.kind === 'bot' && !entry.isStreaming && entry.text.includes('file snapshot is ready')).length === (version === 'first' ? 1 : 2), version + ' completed file turn')
        }
        const snapshots = (await invoke('conv:entries', { conversationId: conversation.id })).entries.filter(entry => entry.toolCall?.htmlPreview)
        assert.equal(snapshots[0].toolCall.htmlPreview.html, documentHtml(base + '/probe'))
        assert.notEqual(snapshots[0].toolCall.htmlPreview.sha256, snapshots[1].toolCall.htmlPreview.sha256)
        assert.equal(snapshots[0].toolCall.htmlPreview.sourcePath, 'index.html')
        const folder = await invoke('bots:workspace', { id: chief.id })
        assert.equal(dirname(folder), workspace)
        assert.notEqual(basename(folder), chief.handle)
        assert.equal(readFileSync(join(folder, 'index.html'), 'utf8'), snapshots[1].toolCall.htmlPreview.html)
        const ready = new Promise(done => win.webContents.once('did-finish-load', done))
        win.webContents.reload(); await ready
        await until(() => evaluate(`Boolean(document.querySelector('[aria-label="Open fai"]'))`), 'reopen bot')
        await evaluate(`document.querySelector('[aria-label="Open fai"]').click()`)
        await until(() => evaluate(`document.querySelectorAll('[aria-label="HTML output: index.html"]').length===2`), 'persisted snapshot cards')
        await evaluate(`document.querySelector('[aria-label="HTML output: index.html"] button').click()`)
        frame = await until(() => win.webContents.mainFrame.frames.find(f => f.url.startsWith('faibots-preview:')), 'file snapshot frame')
        await until(() => frame.executeJavaScript("document.documentElement.dataset.inline==='ran'"), 'file snapshot interaction')
        assert.equal(await frame.executeJavaScript('document.querySelector("h1").textContent'), 'Fictional HTML output')
        await frame.executeJavaScript("document.getElementById('increment').click()")
        assert.equal(await frame.executeJavaScript("document.getElementById('count').textContent"), '1')
        await evaluate("document.querySelector('[role=dialog] button[aria-label=Close]').click()")
        writeFileSync(join(profile, 'html-preview-proof.json'), JSON.stringify({ probe, nativeUrl, hostUrl, interactive: true,
          writtenFilePreview: true, immutableRevisions: true, rendererReopen: true,
          sidebarPinsPersist: true, keyboardUnpinAndJump: true, restoreDefaultPins: true, reviewedWorkspaceWritesAndPreviews: true, perBotMode: true,
          noExternalWindow: true, iframeNavigationBlocked: true, codeView: true, mobileWidth, desktopWidth,
          exactDownload: true, closed: true, restartAfterBlockedNavigation: true, fixture: true }, null, 2))
        console.log('Native HTML preview: interaction, isolation, blocked network/navigation, width, code, download and close passed.')
        finishSmoke(app)
      } catch (error) {
        console.error(error)
        app.exit(1)
      }
    })
  })
  import(pathToFileURL(join(root, 'out/main/index.js')).href).catch(error => { console.error(error); app.exit(1) })
}

async function runSmoke() {
  assert.equal(process.platform, 'win32')
  const profile = mkdtempSync(join(tmpdir(), 'faibots-html-preview-'))
  const source = await fixture()
  try {
    writeFileSync(join(profile, 'fixture.html'), source.html)
    await runElectron(__filename, profile, [profile, source.base], { timeout: 95_000 })
    assert.deepEqual(source.forbiddenRequests, [], 'Preview content made forbidden network requests')
    assert.equal(source.reads.length, 4)
    assert.match(source.reads[0], /does not exist/)
    assert.match(source.reads[1], /Fictional HTML output/)
    assert.match(source.reads[2], /Fictional HTML output/)
    assert.match(source.reads[3], /Revised HTML output/)
    for (const result of source.reads) assert.doesNotMatch(result, /outcome is unknown|action is unresolved/i)
    // The model can say "ready" even when the host marks a turn unresolved.
    const db = new DatabaseSync(join(profile, 'faibots.db'), { readOnly: true })
    try {
      const turns = db.prepare("select status, error from turns where trigger = 'user'").all()
      assert.equal(turns.length, 3)
      assert(turns.every(turn => turn.status === 'sent' && turn.error === null), 'All three turns must finish successfully')
      assert.equal(db.prepare("select count(*) as n from actions where tool_name = 'read_file'").get().n, 0)
    } finally { db.close() }
    const proof = JSON.parse(readFileSync(join(profile, 'html-preview-proof.json'), 'utf8'))
    console.log(JSON.stringify({ status: 'passed', profile, networkRequests: source.forbiddenRequests.length, ...proof }))
  } finally {
    source.server.closeAllConnections()
    source.server.close()
  }
}

if (process.versions.electron) runDesktop()
else runSmoke().catch(error => { console.error(error); process.exitCode = 1 })
