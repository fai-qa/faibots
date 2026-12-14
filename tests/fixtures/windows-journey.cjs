// Real main, preload and renderer, with a private temporary profile and a scripted
// HTTP provider. No external credentials, account discovery or OS integration.
const assert = require('node:assert/strict')
const { mkdtempSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')
const { useProfile, finishSmoke, runElectron } = require('./windows-electron.cjs')

function pageFor(window) {
  const wc = window.webContents
  const evaluate = (fn, ...args) => wc.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
  const invoke = (topic, req) => evaluate((topic, req) => window.faibots.invoke(topic, req), topic, req)
  const wait = async (description, test) => {
    const deadline = performance.now() + 20_000
    do {
      const value = await test()
      if (value) return value
      await delay(50)
    } while (performance.now() < deadline)
    throw new Error('Timed out waiting for ' + description)
  }
  const button = (name, within = 'body') => wait('button ' + name, () => evaluate((name, within) => {
    const root = document.querySelector(within)
    const match = [...(root?.querySelectorAll('button, [role="button"], [role="menuitem"], [role="option"]') ?? [])]
      .find(el => el.getClientRects().length && !el.disabled && el.getAttribute('aria-disabled') !== 'true' &&
        (el.getAttribute('aria-label') === name || el.textContent.trim() === name))
    if (!match) return false
    match.scrollIntoView({ block: 'nearest' })
    match.click()
    return true
  }, name, within))
  const key = (keyCode, modifiers = []) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }
  const type = async (text, selector = 'main textarea') => {
    await wait('visible ' + selector, () => evaluate(sel => {
      const input = [...document.querySelectorAll(sel)].find(el => !el.disabled && el.getClientRects().length)
      input?.focus()
      return !!input && input === document.activeElement
    }, selector))
    await wc.insertText(text)
  }
  return { window, evaluate, invoke, button, wait, key, type }
}

async function desktop(spec) {
  const { app } = require('electron')
  const [stage, profile, baseUrl] = process.argv.slice(-3)
  useProfile(app, profile)
  const changes = []
  app.setAsDefaultProtocolClient = () => { changes.push('protocol'); return false }
  app.setLoginItemSettings = () => { changes.push('login') }
  app.once('browser-window-created', (_event, window) => {
    window.webContents.once('did-finish-load', async () => {
      try {
        const page = pageFor(window)
        await page.wait('the primary chat', () => page.evaluate(() => !!document.querySelector('main textarea')))
        await spec.run({ ...page, profile, stage, baseUrl })
        assert.deepEqual(changes, [])
        finishSmoke(app)
      } catch (error) {
        console.error(error)
        app.exit(1)
      }
    })
  })
  const root = spec.appRoot || resolve(__dirname, '../..')
  await import(pathToFileURL(resolve(root, 'out/main/index.js')).href)
}

async function host(file, spec) {
  const calls = []
  let failure
  const server = createServer(async (req, res) => {
    try {
      if (req.url === '/v1/models') {
        res.setHeader('content-type', 'application/json')
        return res.end(JSON.stringify({ object: 'list', data: spec.models.map(id => ({ id, object: 'model' })) }))
      }
      assert.equal(req.url, '/v1/chat/completions')
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) body += chunk
      const request = JSON.parse(body)
      assert(spec.models.includes(request.model))
      calls.push(request)
      const answer = await spec.reply(request, calls)
      const delta = typeof answer === 'string' ? { content: answer } : answer
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const chunk = (delta, finish_reason) => res.write('data: ' + JSON.stringify({
        id: 'test', object: 'chat.completion.chunk', created: 0, model: request.model, choices: [{ index: 0, delta, finish_reason }]
      }) + '\n\n')
      chunk({ role: 'assistant', ...delta }, null)
      chunk({}, delta.tool_calls ? 'tool_calls' : 'stop')
      res.end('data: [DONE]\n\n')
    } catch (error) {
      failure ??= error
      res.destroy()
    }
  })
  const profile = mkdtempSync(join(tmpdir(), 'faibots-journey-'))
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  try {
    for (const stage of spec.stages) {
      await spec.beforeStage?.({ stage, profile })
      await runElectron(file, profile, [stage, profile, 'http://127.0.0.1:' + server.address().port + '/v1'], { stage, timeout: 90_000 })
      if (failure) throw failure
    }
    await spec.verify(calls)
  } catch (error) {
    throw failure ?? error
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

module.exports = function journey(file, spec) {
  if (process.versions.electron) desktop(spec).catch(error => { console.error(error); require('electron').app.exit(1) })
  else host(file, spec).catch(error => { console.error(error); process.exitCode = 1 })
}
