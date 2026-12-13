// Opt-in Windows desktop proof using a disposable profile and real human speech.
// Both directions are in memory. Refuse real capture and use silent Web Audio sinks.
const assert = require('node:assert/strict')
const { spokenDigits } = require('./fixtures/windows-voice-input.cjs')
const digits = /one[\s,.-]+two[\s,.-]+three|1\D*2\D*3/i
const { mkdtempSync, writeFileSync, readFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const { runElectron, useProfile, finishSmoke } = require('./fixtures/windows-electron.cjs')
const { renderer, until, captureRendered } = require('./fixtures/windows-renderer.cjs')

const modelId = 'voice-fixture'
const answer = 'The forecast is sunny in the morning with a little rain after lunch.'

function desktop() {
  const { app } = require('electron')
  const [profile, origin] = process.argv.slice(-2)
  assert(profile.startsWith(join(tmpdir(), 'faibots-voice-')))
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  useProfile(app, profile)
  app.commandLine.appendSwitch('mute-audio')
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  app.once('browser-window-created', (_event, win) => {
    const view = win.webContents
    view.setAudioMuted(true)
    view.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    const { evaluate, invoke, contains, click, select } = renderer(view)
    const shot = async name => writeFileSync(join(profile, name + '.png'), await captureRendered(view, name))
    const shortcut = type => view.sendInputEvent({ type, keyCode: 'Space', modifiers: ['control'] })
    view.once('did-finish-load', async () => {
      try {
        await until(() => evaluate('Boolean(window.faiVoice)'), 'voice preload')
        assert.equal((await invoke('settings:get')).workspaceRoot, join(profile, 'workspaces'))
        const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Voice fixture',
          enabled: true, baseUrl: origin + '/v1', defaultModelId: modelId })
        const bot = (await invoke('bots:list')).find(item => item.isPrimary)
        await invoke('bots:update', { id: bot.id, patch: { model: { providerId: provider.id, modelId } } })
        const conversation = await invoke('conv:open-dm', { botId: bot.id })
        const history = async () => (await invoke('conv:entries', { conversationId: conversation.id })).entries
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
        view.focus()
        await until(() => win.isVisible() && win.isFocused() && evaluate('document.hasFocus()'), 'focused window')
        await click('Talk to fai')
        await select('Speech language', 'auto')
        await contains('148 MB')
        await evaluate(`Promise.all(document.querySelector('[role="dialog"]').getAnimations().map(a => a.finished)).then(() => true)`)
        await shot('voice-options')
        await click('OpenAI')
        await contains('OpenAI receives audio')
        await shot('voice-openai')
        await click('Local Whisper')
        await click('Enable voice')
        await contains('Downloading Whisper')
        await click('Cancel download')
        await click('Retry download')
        await until(() => evaluate(`document.querySelector('progress[aria-label="Whisper download"]')?.value > 0 ||
          !!document.querySelector('[aria-label="Hold to talk"]')`), 'download progress', 60_000)
        await shot('voice-download')
        await until(() => evaluate('!!document.querySelector(\'[aria-label="Hold to talk"]\')'), 'shortcut', 240_000)
        const input = readFileSync(join(profile, 'spoken.pcm')).toString('base64')
        await evaluate(`(() => {
          const Native = window.AudioContext
          window.AudioContext = class extends Native {
            constructor() { super({ sinkId: { type: 'none' } }) }
            createBufferSource() {
              const source = super.createBufferSource()
              const start = source.start.bind(source)
              source.start = () => {
                window.played = source.buffer.length
                const stop = source.stop.bind(source)
                source.stop = () => { window.stopped = true; stop() }
                start()
              }
              return source
            }
          }
          window.captures = 0
          navigator.mediaDevices.getUserMedia = async constraints => {
            if (constraints.video || !constraints.audio) throw Error('Expected audio only')
            window.captures++
            const context = new Native({ sinkId: { type: 'none' } })
            const dest = context.createMediaStreamDestination()
            const source = context.createBufferSource()
            const pcm = new Int16Array(Uint8Array.from(atob(${JSON.stringify(input)}), c => c.charCodeAt(0)).buffer)
            source.buffer = window.silentInput ? context.createBuffer(1, context.sampleRate, context.sampleRate)
              : context.createBuffer(1, pcm.length, 16000)
            if (!window.silentInput) source.buffer.copyToChannel(Float32Array.from(pcm, x => x / 32768), 0)
            source.connect(dest)
            window.track = dest.stream.getAudioTracks()[0]
            source.onended = () => { window.inputDone = true }
            await context.resume()
            source.start(context.currentTime + 0.25)
            return dest.stream
          }
        })()`)
        const search = 'document.querySelector(\'input[aria-label="Search bots"]\')'
        const composer = 'document.querySelector(\'textarea[aria-label="Message fai"]\')'
        await evaluate(search + '.focus()')
        await evaluate("window.addEventListener('keyup', () => { window.searchKeyReleased = true }, {once:true})")
        shortcut('keyDown')
        shortcut('keyUp')
        await until(() => evaluate('window.searchKeyReleased'), 'shortcut in sidebar')
        assert.equal(await evaluate('window.captures'), 0)
        await evaluate(composer + '.focus()')
        shortcut('keyDown')
        await contains('Release to review')
        await until(() => evaluate(`Number(document.querySelector('[role="meter"]')?.getAttribute('aria-valuenow')) > 0`), 'live audio level')
        await shot('voice-listening')
        await until(() => evaluate('window.inputDone'), 'end of question')
        shortcut('keyUp')
        await until(() => evaluate("window.track.readyState === 'ended'"), 'microphone released')
        await until(() => evaluate("document.body.innerText.includes('Send to fai')"), 'review transcript', 125_000)
        assert.equal(await evaluate(`!!document.querySelector('[role="meter"]')`), false)
        const transcript = await evaluate('document.querySelector(\'[aria-label="Voice message"]\').value')
        assert.match(transcript, digits)
        assert(await evaluate('!document.querySelector(\'[aria-label="Send message"]\').getClientRects().length'),
          'Voice review replaces the typed composer')
        assert.equal((await history()).filter(post => post.author.kind === 'user').length, 0)
        await shot('voice-review')
        await click('Send to fai')
        await until(() => evaluate('window.played > 16000'), 'spoken reply')
        await shot('voice-speaking')
        const posts = await history()
        const user = posts.find(post => post.author.kind === 'user')
        assert.equal(user.text, transcript)
        assert(posts.some(post => post.replyToId === user.id && post.text === answer && !post.isStreaming))
        view.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
        view.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
        await until(() => evaluate("window.stopped && !document.body.innerText.includes('fai is speaking')"), 'stopped readout')
        assert.equal(await evaluate('window.captures'), 1)
        // Keep the real user's Windows input out of this simulated mute and retry.
        view.ipc.removeHandler('voice:microphoneMuted')
        let muteChecks = 0
        view.ipc.handle('voice:microphoneMuted', () => ++muteChecks === 1)
        for (const message of ['Your default microphone is muted', 'I couldn’t hear you']) {
          await evaluate('window.silentInput = true; window.inputDone = false')
          await evaluate(composer + '.focus()')
          shortcut('keyDown')
          await contains('Release to review')
          await until(() => evaluate('window.inputDone'), 'end of silent clip')
          shortcut('keyUp')
          await contains(message)
          assert(await evaluate("window.track.readyState === 'ended'"))
          if (muteChecks === 1) await shot('voice-muted')
        }
        assert.equal(muteChecks, 2)
        shortcut('keyDown')
        await contains('Release to review')
        await evaluate(search + '.focus()')
        await until(() => evaluate("window.track.readyState === 'ended'"), 'cancel on focus change')
        shortcut('keyUp')
        await evaluate(composer + '.focus()')
        shortcut('keyDown')
        await contains('Release to review')
        win.hide()
        await until(() => evaluate("window.track.readyState === 'ended'"), 'cancel on hide')
        assert.equal(await evaluate('window.captures'), 5)
        assert.equal((await history()).filter(post => post.author.kind === 'user').length, 1)
        console.log('Passed recognition, release, review, chat, readout, mute and quiet input, Escape, shortcut isolation and cancel on focus loss or hide.')
        finishSmoke(app)
      } catch (error) {
        console.error(error)
        console.error({ visible: win.isVisible(), focused: win.isFocused(), minimized: win.isMinimized() })
        console.error(await evaluate('document.body.innerText.slice(0,1600)').catch(() => ''))
        app.exit(1)
      }
    })
  })
  import(pathToFileURL(join(process.env.FAIBOTS_SMOKE_ASAR || join(__dirname, '..'), 'out/main/index.js')).href).catch(error => { console.error(error); app.exit(1) })
}

async function run() {
  assert.equal(process.platform, 'win32')
  const profile = mkdtempSync(join(tmpdir(), 'faibots-voice-'))
  writeFileSync(join(profile, 'spoken.pcm'), await spokenDigits())
  const calls = []
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ data: [{ id: modelId, object: 'model' }] }))
    }
    if (req.url !== '/v1/chat/completions') { res.writeHead(404); return res.end() }
    let body = ''
    for await (const chunk of req) body += chunk
    calls.push(JSON.parse(body))
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const [delta, finish_reason] of [[{ role: 'assistant', content: answer }, null], [{}, 'stop']]) {
      res.write('data: ' + JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 0, model: modelId,
        choices: [{ index: 0, delta, finish_reason }] }) + '\n\n')
    }
    res.end('data: [DONE]\n\n')
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  try {
    await runElectron(__filename, profile, [profile, 'http://127.0.0.1:' + server.address().port], { timeout: 400_000 })
    assert.equal(calls.length, 1)
    assert.match(JSON.stringify(calls[0].messages.at(-1).content), digits)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
if (process.versions.electron) desktop()
else run().catch(error => { console.error(error); process.exitCode = 1 })
