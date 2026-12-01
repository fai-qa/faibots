// Exercises the real preload, services and renderer using fictional profiles and synthetic audio.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { createServer } = require('node:http')
const { setTimeout: delay } = require('node:timers/promises')

async function desktop() {
  const { app, desktopCapturer, nativeImage } = require('electron')
  const [mode, profile, endpoint] = process.argv.slice(-3)
  app.setPath('userData', profile)
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream')
  delete process.env.ELECTRON_RENDERER_URL
  // A single synthetic pixel replaces real desktop capture for this test only.
  desktopCapturer.getSources = async () => [{ id: 'window:fixture', name: 'Fictional sample',
    thumbnail: nativeImage.createFromBitmap(Buffer.from([0, 128, 255, 255]), { width: 1, height: 1 }) }]
  app.once('browser-window-created', (_event, window) => {
    window.webContents.once('did-finish-load', async () => {
      const evaluate = async code => { try { return await window.webContents.executeJavaScript(code, true) } catch (error) { throw new Error('Renderer evaluation failed: ' + code.slice(0, 240), { cause: error }) } }
      const invoke = (channel, req) => evaluate(`window.faibots.invoke(${JSON.stringify(channel)},${JSON.stringify(req)})`)
      const wait = async (fn, label) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await delay(100) } throw new Error('Timed out: ' + label) }
      const click = async (selector, label) => {
        const query = `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(label)})`
        await wait(() => evaluate(`Boolean(${query})`), label)
        await evaluate(`${query}.click()`)
      }
      try {
        await wait(() => evaluate('Boolean(document.querySelector("main textarea"))'), 'startup')
        const bot = (await invoke('bots:list')).find(b => b.isPrimary)
        const proofPath = join(profile, 'capability-proof.json')
        if (mode === 'reopen') {
          const proof = JSON.parse(readFileSync(proofPath, 'utf8'))
          const meeting = (await invoke('meetings:list', { botId: bot.id })).find(m => m.id === proof.meetingId)
          assert.equal(meeting.state, 'ready'); assert.equal(meeting.transcripts.length, 1)
          assert((await invoke('content:read-page', { projectId: proof.projectId, pageId: proof.pageId })).body.includes('Avery'))
          assert.equal((await invoke('plugins:list')).length, 1)
          assert((await invoke('bots:list')).some(b => b.name === 'Notes helper'))
          console.log('Capability restart passed: transcript, reviewed Page, plugin ownership and imported bot retained.')
          app.quit(); return
        }
        if (!await evaluate('Boolean(document.querySelector("aside[aria-label=Details]"))'))
          await evaluate(`document.querySelector('button[aria-label^="Toggle details"]').click()`)
        await click('[role=tab]', 'Meetings')
        await wait(() => evaluate('document.body.innerText.includes("Everyone has agreed")'), 'meeting controls')
        await evaluate('document.querySelector("aside[aria-label=Details] input[type=checkbox]").click()')
        await click('button', 'Start recording')
        await wait(async () => (await invoke('meetings:list', { botId: bot.id }))[0]?.bytes > 0, 'synthetic audio persisted')
        await click('button', 'Stop recording')
        await wait(async () => (await invoke('meetings:list', { botId: bot.id }))[0]?.state === 'recorded', 'recording stopped')
        const meeting = (await invoke('meetings:list', { botId: bot.id }))[0]
        const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Local speech fixture', baseUrl: endpoint,
          enabled: true, defaultModelId: 'fixture' })
        const transcribed = await invoke('meetings:transcribe', { id: meeting.id, providerId: provider.id, model: 'fixture-speech', consent: true })
        assert.equal(transcribed.transcripts[0].text, 'Avery will circulate the agenda.')
        await invoke('meetings:review', { id: meeting.id, summary: 'Avery: circulate the agenda.', revision: 1 })
        const project = await invoke('projects:create', { name: 'Fictional meeting' })
        const page = await invoke('meetings:save-project', { id: meeting.id, projectId: project.id })
        assert.equal((await invoke('content:project', { projectId: project.id })).pages.length, 1)
        const exported = await invoke('bots:export-recipe', { id: bot.id })
        assert.deepEqual(exported.memory, [])
        const recipe = { ...exported, profile: { ...exported.profile, name: 'Notes helper' } }
        const preview = await invoke('bots:preview-recipe', { recipe })
        await invoke('bots:import-recipe', { recipe: preview.recipe })
        const bundle = (await invoke('plugins:catalog'))[0]
        const proposed = await invoke('plugins:preview', { manifest: JSON.stringify(bundle.manifest) })
        await invoke('plugins:apply', { token: proposed.token })
        assert.equal((await invoke('plugins:list'))[0].active, false)
        const skill = (await invoke('skills:list', {})).find(s => s.name.startsWith('plugin-'))
        assert(skill)
        const original = await invoke('skills:read-for-edit', { id: skill.id })
        const edit = await invoke('skills:preview-edit', { input: { id: skill.id, name: original.skill.name,
          description: original.skill.description, body: original.skill.body + '\nKeep the summary concise.' }, expectedRevision: original.revision })
        await invoke('skills:apply-edit', { token: edit.token })
        await assert.rejects(invoke('skills:preview-edit', { input: { id: skill.id, name: original.skill.name, description: original.skill.description, body: 'Old draft' }, expectedRevision: original.revision }))
        const knowledge = await invoke('knowledge:propose', { botId: bot.id, change: { kind: 'memory-fact', text: 'The fictional review is at noon.' } })
        await click('[role=tab]', 'Review')
        await click('summary', 'Compare current-at-proposal and proposed content')
        await wait(() => evaluate('document.body.innerText.includes("The fictional review is at noon.")'), 'knowledge review')
        const decisions = await invoke('knowledge:decide', { botId: bot.id, ids: [knowledge.id], decision: 'accept' })
        assert.equal(decisions[0].status, 'accepted')
        assert((await invoke('memory:list', { botId: bot.id })).some(fact => fact.text === 'The fictional review is at noon.'))
        await click('[role=tab]', 'Activity')
        await wait(() => evaluate('document.body.innerText.includes("Refresh")'), 'activity controls')
        await click('[role=tab]', 'Profile')
        await click('button', 'Import recipe')
        await wait(() => evaluate('document.body.innerText.includes("Create bot from recipe")'), 'recipe review dialog')
        await click('button', 'Cancel')
        await evaluate(`document.querySelector('button[aria-label="Capture context"]').click()`)
        await wait(() => evaluate(`Boolean([...document.querySelectorAll('select[aria-label="Window to capture"] option')].find(e => e.textContent === 'Fictional sample'))`), 'synthetic capture preview')
        await evaluate(`(() => { const select=document.querySelector('select[aria-label="Window to capture"]'); select.value=select.options[1].value; select.dispatchEvent(new Event('change',{bubbles:true})) })()`)
        await click('button', 'Attach capture')
        await wait(() => evaluate('document.querySelector("main")?.innerText.includes(".png")'), 'capture attached to draft')
        writeFileSync(proofPath, JSON.stringify({ meetingId: meeting.id, projectId: project.id, pageId: page.pageId }))
        console.log('Capability desktop passed: synthetic audio capture/transcription, reviewed Page, recipe import, plugin install, stale skill edit rejection, Activity and capture UI.')
        app.quit()
      } catch (error) { console.error(error); app.exit(1) }
    })
  })
  await import(pathToFileURL(resolve(__dirname, '../out/main/index.js')).href)
}

async function main() {
  const server = createServer(async (req, res) => {
    let bytes = 0; for await (const chunk of req) bytes += chunk.length
    assert.equal(req.url, '/v1/audio/transcriptions'); assert(bytes > 100)
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ text: 'Avery will circulate the agenda.' }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const profile = mkdtempSync(join(tmpdir(), 'faibots-capabilities-'))
  try {
    for (const mode of ['create', 'reopen']) {
      const code = await new Promise((resolve, reject) => {
        const child = spawn(process.env.FAIBOTS_SMOKE_ELECTRON || require('electron'), [__filename, mode, profile, `http://127.0.0.1:${server.address().port}/v1`], { stdio: 'inherit', timeout: 90_000 })
        child.on('error', reject); child.on('close', resolve)
      })
      assert.equal(code, 0, `Capability stage ${mode} failed`)
    }
  } finally { server.closeAllConnections(); server.close() }
}
if (process.versions.electron) desktop().catch(error => { console.error(error); require('electron').app.exit(1) })
else main().catch(error => { console.error(error); process.exitCode = 1 })
