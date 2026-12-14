// Exercises the real preload, services and renderer using fictional profiles and synthetic audio.
const assert = require('node:assert/strict')
const { useProfile, finishSmoke, runElectron } = require('./fixtures/windows-electron.cjs')
const { mkdtempSync, readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { createServer } = require('node:http')
const { setTimeout: delay } = require('node:timers/promises')

async function desktop() {
  const { app, desktopCapturer, nativeImage } = require('electron')
  const [mode, profile, endpoint] = process.argv.slice(-3)
  useProfile(app, profile)
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream')
  delete process.env.ELECTRON_RENDERER_URL
  // Both enumeration and selected pixels are synthetic; never read the real desktop.
  const width = 2560, height = 1440, bitmap = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const offset = (y * width + x) * 4
    bitmap[offset] = x % 256; bitmap[offset + 1] = y % 256
    bitmap[offset + 2] = (x + y) % 256; bitmap[offset + 3] = 255
  }
  const selectedImage = nativeImage.createFromBitmap(bitmap, { width, height })
  const listImage = selectedImage.resize({ width: 480, height: 270 })
  const captureRequests = []
  desktopCapturer.getSources = async options => {
    captureRequests.push(options)
    return [{ id: 'window:fixture', name: 'Fictional sample',
      thumbnail: options.thumbnailSize.width > 480 ? selectedImage : listImage }]
  }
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
          await require('./fixtures/meeting-destinations.cjs')({ proof, evaluate, invoke, wait, click, botId: bot.id })
          console.log('Capability restart passed: transcript, reviewed Page, plugin ownership and imported bot retained.')
          finishSmoke(app); return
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
        assert.equal(await evaluate('document.querySelector("aside[aria-label=Details] input[type=checkbox]").checked'), false)
        const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Local speech fixture', baseUrl: endpoint,
          enabled: true, defaultModelId: 'fixture' })
        await require('./fixtures/meeting-confirmation.cjs')({ provider, meeting, evaluate, invoke, wait, click })
        const transcribed = (await invoke('meetings:list', { botId: bot.id }))[0]
        assert.equal(transcribed.transcripts[0].text, 'Avery will circulate the agenda.')
        await invoke('meetings:review', { id: meeting.id, version: transcribed.updatedAt, summary: 'Avery: circulate the agenda.', revision: 1 })
        const project = await invoke('projects:create', { name: 'Fictional meeting' })
        const page = await invoke('meetings:save-project', { id: meeting.id, projectId: project.id,
          projectName: project.name, revision: 1, summary: 'Avery: circulate the agenda.' })
        const other = await invoke('projects:create', { name: project.name })
        const second = await invoke('meetings:start', { title: meeting.title, botId: bot.id, input: 'microphone',
          mimeType: 'audio/webm', consent: true })
        const stopped = await invoke('meetings:stop', { id: second.id })
        const revised = await invoke('meetings:transcript', { id: second.id, version: stopped.updatedAt, text: 'Omar will confirm the venue.' })
        await invoke('meetings:review', { id: second.id, version: revised.updatedAt, summary: 'Omar: confirm the venue.', revision: 1 })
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
        await click('button', 'Import bot')
        await wait(() => evaluate('document.body.innerText.includes("Create bot")'), 'recipe review dialog')
        await click('button', 'Cancel')
        window.setContentSize(1280, 820)
        await evaluate(`document.querySelector('button[aria-label="Capture context"]').click()`)
        const captureSelect = 'select[aria-label="Window or screen to capture"]'
        await wait(() => evaluate(`Boolean([...document.querySelectorAll('${captureSelect} option')].find(e => e.textContent === 'Fictional sample'))`), 'synthetic capture preview')
        await evaluate(`(() => { const select=document.querySelector('${captureSelect}'); select.value=select.options[1].value; select.dispatchEvent(new Event('change',{bubbles:true})) })()`)
        await wait(() => evaluate(`(() => { const image=document.querySelector('[role=dialog] img'); return image?.complete && image.naturalWidth===2560 && image.naturalHeight===1440 })()`), 'selected full-size synthetic capture')
        assert.equal(captureRequests.length, 2)
        assert.deepEqual(captureRequests[0].thumbnailSize, { width: 480, height: 300 })
        assert.deepEqual(captureRequests[1].thumbnailSize, { width: 2560, height: 1600 })
        assert.deepEqual(captureRequests[1].types, ['window'])
        const footer = await evaluate(`(() => {
          const dialog=document.querySelector('[role=dialog]'), body=dialog.querySelector('.scroll-y'), footer=dialog.querySelector('footer')
          const actions=[...footer.querySelectorAll('button')]
          const rects=actions.map(button => { const r=button.getBoundingClientRect(); return { top:r.top,bottom:r.bottom,left:r.left,right:r.right } })
          const top=footer.getBoundingClientRect().top; body.scrollTop=body.scrollHeight
          return { width:innerWidth,height:innerHeight,labels:actions.map(button=>button.textContent.trim()),rects,
            scrolls:body.scrollHeight>body.clientHeight,scrolled:body.scrollTop>0,separate:!body.contains(footer),top,after:footer.getBoundingClientRect().top }
        })()`)
        assert.equal(footer.width, 1280); assert.equal(footer.height, 820)
        assert.deepEqual(footer.labels, ['Cancel', 'Attach capture'])
        assert(footer.scrolls && footer.scrolled && footer.separate, 'Capture body must scroll independently of its footer')
        assert.equal(footer.top, footer.after, 'Capture footer must not scroll with the image')
        for (const rect of footer.rects) assert(rect.top >= 0 && rect.bottom <= footer.height && rect.left >= 0 && rect.right <= footer.width, 'Capture actions must stay inside the viewport')
        const region = { x: 10, y: 20, width: 400, height: 200 }
        for (const [label, value] of [['Left (x)', region.x], ['Top (y)', region.y], ['Width', region.width], ['Height', region.height]]) {
          await evaluate(`(() => { const input=document.querySelector('[role=dialog] input[aria-label=${JSON.stringify(label)}]'); input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(String(value))}); input.dispatchEvent(new Event('input',{bubbles:true})); if(document.activeElement!==input) throw Error('Crop input is not focusable') })()`)
        }
        await wait(() => evaluate(`Boolean([...document.querySelectorAll('[role=dialog] footer button')].find(e=>e.textContent.trim()==='Attach capture' && !e.disabled))`), 'valid numeric crop')
        await click('button', 'Attach capture')
        await wait(() => evaluate('document.querySelector("main")?.innerText.includes(".png")'), 'capture attached to draft')
        const savedCaptures = readdirSync(join(profile, 'captures')).filter(name => name.endsWith('.png'))
        assert.equal(savedCaptures.length, 1)
        const captureBytes = readFileSync(join(profile, 'captures', savedCaptures[0]))
        assert.deepEqual(nativeImage.createFromBuffer(captureBytes).getSize(), { width: 400, height: 200 })
        assert.deepEqual(captureBytes, selectedImage.crop(region).toPNG(), 'Attached crop must use exactly the selected pixels')
        assert.equal(captureRequests.length, 2, 'Attaching must not recapture the source')
        writeFileSync(proofPath, JSON.stringify({ meetingId: meeting.id, projectId: project.id, pageId: page.pageId,
          secondId: second.id, otherId: other.id,
          capture: { synthetic: true, selectedSize: { width, height }, crop: region, exactPixels: true, persistentFooter: true, viewport: { width: footer.width, height: footer.height } } }))
        console.log('Capability desktop passed: synthetic audio capture/transcription, reviewed Page, recipe import, plugin install, stale skill edit rejection, Activity, full-size capture selection, exact numeric crop and persistent footer.')
        finishSmoke(app)
      } catch (error) { console.error(error); app.exit(1) }
    })
  })
  await import(pathToFileURL(resolve(__dirname, '../out/main/index.js')).href)
}

async function main() {
  let sent = 0
  const server = createServer(async (req, res) => {
    sent++
    let bytes = 0; for await (const chunk of req) bytes += chunk.length
    assert.equal(req.url, '/v1/audio/transcriptions'); assert(bytes > 100)
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ text: 'Avery will circulate the agenda.' }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const profile = mkdtempSync(join(tmpdir(), 'faibots-capabilities-'))
  try {
    for (const mode of ['create', 'reopen']) {
      await runElectron(__filename, profile, [mode, profile, 'http://127.0.0.1:' + server.address().port + '/v1'], {
        stage: mode, timeout: 90_000
      })
      assert.equal(sent, 1, 'only the freshly confirmed recording should reach the provider')
    }
  } finally { server.closeAllConnections(); server.close() }
}
if (process.versions.electron) desktop().catch(error => { console.error(error); require('electron').app.exit(1) })
else main().catch(error => { console.error(error); process.exitCode = 1 })
