// Production Electron renderer checks, using a disposable profile and fixture events only.
// No model, provider, real user data or production-only testing hooks are involved.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { existsSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')

const root = resolve(__dirname, '..')
const avatar = '.fai-avatar'
const transparentImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBUkAAAAASUVORK5CYII='

async function until(check, description, timeout = 15_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const result = await check()
    if (result) return result
    await delay(80)
  }
  throw new Error('Timed out: ' + description)
}

function runDesktop() {
  const { app } = require('electron')
  const profile = process.argv.at(-1)
  assert(process.argv.includes(`--user-data-dir=${profile}`), 'An explicit disposable profile is required')
  let protocolRegistrations = 0
  app.setPath('userData', profile)
  app.setAsDefaultProtocolClient = () => { protocolRegistrations++; throw new Error('Character smoke test must not register a protocol handler') }
  delete process.env.ELECTRON_RENDERER_URL
  let started = false
  app.on('browser-window-created', (_event, win) => {
    if (started) return
    started = true
    win.webContents.once('did-finish-load', async () => {
      const evaluate = async code => {
        try { return await win.webContents.executeJavaScript(code) }
        catch (error) { throw new Error(`Renderer check failed: ${code.slice(0, 280)}\n${error}`) }
      }
      const invoke = (channel, args) => evaluate(`window.faibots.invoke(${JSON.stringify(channel)},${JSON.stringify(args)})`)
      const query = selector => `document.querySelector(${JSON.stringify(selector)})`
      const clickSelector = async selector => {
        await until(() => evaluate(`Boolean(${query(selector)})`), selector)
        await evaluate(`${query(selector)}.click()`)
      }
      const click = async (label, scope = 'document') => {
        const match = `[...(${scope}?.querySelectorAll('button')??[])].find(e=>e.textContent.trim()===${JSON.stringify(label)}&&!e.disabled)`
        await until(() => evaluate(`Boolean(${match})`), label)
        await evaluate(`${match}.click()`)
      }
      const count = selector => evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`)
      const receipt = { fixture: true, providerUsed: false, productionRenderer: true }
      try {
        await until(() => evaluate('Boolean(window.faibots)'), 'preload')
        win.webContents.debugger.attach('1.3')
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }]
        })
        const chief = (await invoke('bots:list')).find(bot => bot.isPrimary)
        assert(chief, 'Fresh profile must contain the main assistant')
        const conversation = await invoke('conv:open-dm', { botId: chief.id })
        await clickSelector('[aria-label="Open fai"]')
        await until(() => count('section[aria-label="fai"] .fai-avatar canvas'), 'fai welcome canvas')
        await until(() => evaluate(`${query('section[aria-label="fai"] .fai-avatar[data-phase="idle"]')}?.dataset.motion==='running'`), 'visible welcome motion')
        assert.equal(await count('[aria-label="Open fai"] + span .fai-avatar'), 1, 'Sidebar must use fai')
        assert.equal(await count('section[aria-label="fai"] > header .fai-avatar'), 1, 'Chat header must use fai')
        assert.equal(await count('.fai-avatar[role="img"][aria-label="fai"]'), await count(avatar), 'Each fai illustration has an accessible name')
        assert.equal(await count('section[aria-label="fai"] > header .fai-avatar[data-phase="static"]'), 1, 'Non-live header stays still')
        receipt.identity = { sidebar: true, header: true, welcome: true }
        writeFileSync(join(profile, 'fai-welcome.png'), (await win.webContents.capturePage()).toPNG())

        // Count actual draw calls rather than accepting a data attribute as animation proof.
        await evaluate(`window.__faiDraws=0; window.__originalDrawElements=WebGLRenderingContext.prototype.drawElements;
          WebGLRenderingContext.prototype.drawElements=function(...args){window.__faiDraws++;return window.__originalDrawElements.apply(this,args)};void 0`)
        const webgl = await count('.fai-avatar[data-renderer="webgl"]') > 0
        receipt.webglAvailable = webgl
        if (webgl) await until(() => evaluate('window.__faiDraws>12'), '3D draw loop')
        const media = async value => {
          await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-reduced-motion', value }]
          })
          await until(() => evaluate(`matchMedia('(prefers-reduced-motion: reduce)').matches===${value === 'reduce'}`), value)
        }
        await media('reduce')
        await until(() => evaluate(`[...document.querySelectorAll('${avatar}')].every(e=>e.dataset.motion==='paused')`), 'motion paused')
        await delay(200)
        const stillDraws = await evaluate('window.__faiDraws')
        await delay(350)
        assert.equal(await evaluate('window.__faiDraws'), stillDraws, 'Reduced motion must stop repeated 3D draws')
        assert(await evaluate(`[...document.querySelectorAll('${avatar} .fai-avatar__float, ${avatar} .fai-avatar__eyes')].every(e=>getComputedStyle(e).animationName==='none')`), 'Reduced motion must stop vector animation')
        await media('no-preference')
        if (webgl) await until(async () => (await evaluate('window.__faiDraws')) > stillDraws + 12, 'motion resumed')
        receipt.reducedMotion = true

        win.hide()
        await until(() => evaluate('document.hidden'), 'hidden window')
        await delay(180)
        const hiddenDraws = await evaluate('window.__faiDraws')
        await delay(280)
        assert.equal(await evaluate('window.__faiDraws'), hiddenDraws, 'Hidden app must stop 3D work')
        win.show()
        await until(() => evaluate('!document.hidden'), 'visible window')
        if (webgl) await until(async () => (await evaluate('window.__faiDraws')) > hiddenDraws + 12, 'visible motion resumed')
        receipt.hiddenSuspension = true

        // Exercise the existing event bridge. These are fixture phases, not AI output.
        for (const [phase, pose] of [['reading', 'listening'], ['thinking', 'thinking'], ['tool', 'thinking'], ['typing', 'guiding'], ['waiting', 'listening']]) {
          win.webContents.send('bot:state', { state: { botId: chief.id, conversationId: conversation.id, phase, updatedAt: Date.now() } })
          await until(() => count(`section[aria-label="fai"] > header .fai-avatar[data-phase="${phase}"][data-pose="${pose}"]`), phase + ' header')
          assert.equal(await count(`[aria-label="Open fai"] + span .fai-avatar[data-phase="${phase}"]`), 1)
          assert(await count(`.fai-avatar[style*="18px"][data-phase="${phase}"]`), phase + ' presence avatar')
        }
        win.webContents.send('bot:state', { state: { botId: chief.id, conversationId: conversation.id, phase: 'idle', updatedAt: Date.now() + 1 } })
        await until(() => count('section[aria-label="fai"] > header .fai-avatar[data-phase="static"]'), 'idle header')
        win.webContents.send('bot:state', { state: { botId: chief.id, conversationId: conversation.id, phase: 'thinking', updatedAt: Date.now() - 600_000 } })
        await until(() => evaluate("document.body.textContent.includes('Status unknown')"), 'stale fixture status')
        assert.equal(await count('section[aria-label="fai"] > header .fai-avatar[data-phase="thinking"]'), 0, 'Stale state must not show thinking')
        win.webContents.send('bot:state', { state: { botId: chief.id, conversationId: conversation.id, phase: 'idle', updatedAt: Date.now() + 2 } })
        receipt.fixturePhases = ['reading', 'thinking', 'tool', 'typing', 'waiting', 'idle', 'stale']

        // Details intentionally floats over the chat at narrow widths; measure the unobscured chat.
        if (await count('aside[aria-label="Details"]')) await clickSelector('[aria-label="Close details"]')
        win.setSize(900, 600)
        await delay(180)
        const dimensions = await evaluate(`({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth+1,
          avatars:[...document.querySelectorAll('${avatar}')].map(e=>{const r=e.getBoundingClientRect();return {w:r.width,h:r.height,x:r.x,y:r.y}})})`)
        assert.equal(dimensions.overflow, false, 'Character integration caused horizontal overflow')
        assert(dimensions.avatars.every(r => r.w > 0 && r.h > 0 && r.x >= 0 && r.x + r.w <= dimensions.width + 1), 'Avatar outside narrow window')
        const centered = await evaluate(`(()=>{const frame=document.querySelector('section[aria-label="fai"]').getBoundingClientRect();const face=document.querySelector('section[aria-label="fai"] .fai-avatar[data-phase="idle"]').getBoundingClientRect();return {difference:Math.abs((frame.left+frame.right-face.left-face.right)/2),inside:face.left>=frame.left&&face.right<=frame.right}})()`)
        assert(centered.inside && centered.difference <= 2, 'Welcome face must remain centered within the narrow chat pane')
        dimensions.centered = centered
        receipt.minimumWindow = dimensions
        writeFileSync(join(profile, 'fai-minimum-window.png'), (await win.webContents.capturePage()).toPNG())
        win.setSize(1280, 820)

        // Loss of the actual GPU context must produce the supplied vector fallback.
        if (webgl) {
          const lost = await evaluate(`(()=>{const c=document.querySelector('${avatar}[data-renderer="webgl"] canvas');const gl=c?.getContext('webgl');const ext=gl?.getExtension('WEBGL_lose_context');if(!ext)return false;ext.loseContext();return true})()`)
          assert(lost, 'Native WebGL must expose the context-loss test extension')
          await until(() => count('section[aria-label="fai"] .fai-avatar[data-phase="idle"][data-renderer="svg"]'), 'context-loss fallback')
          assert.equal(await evaluate("getComputedStyle(document.querySelector('section[aria-label=\"fai\"] .fai-avatar[data-phase=\"idle\"] svg')).visibility"), 'visible')
          receipt.contextLossFallback = true
        } else receipt.contextLossFallback = 'No WebGL context available; initial SVG fallback checked'

        if (!await count('aside[aria-label="Details"]')) await clickSelector('button[aria-label^="Toggle details"]')
        await click('Profile', query('aside[aria-label="Details"]'))
        await clickSelector('button[aria-label="Edit Bot avatar"]')
        await until(() => count('[role="dialog"] .fai-avatar'), 'main editor preview')
        const dialog = query('[role="dialog"]')
        assert.equal(await count('[role="dialog"] [aria-label="Character shape"]'), 0, 'Main editor must not expose ineffective shape choices')
        assert.equal(await evaluate(`${dialog}.querySelector('[role="radio"][aria-checked="true"]').textContent.trim()`), 'fai')
        await click('Upload', dialog)
        await click('Reset', dialog)
        assert.equal(await evaluate(`${dialog}.querySelector('[role="radio"][aria-checked="true"]').textContent.trim()`), 'fai', 'Reset restores source as well as avatar')
        await click('Cancel', dialog)
        assert.deepEqual((await invoke('bots:list')).find(bot => bot.id === chief.id).avatar, chief.avatar, 'Cancel must preserve the stored avatar')

        // Apply a fixture upload through the real persisted bot API, then test preview/reset/save.
        await invoke('bots:update', { id: chief.id, patch: { avatar: { ...chief.avatar, imageDataUrl: transparentImage } } })
        await until(() => count('[aria-label="Open fai"] + span img[alt="fai"]'), 'custom avatar in sidebar')
        assert.equal(await count('.fai-avatar'), 0, 'Uploaded picture takes precedence throughout the app')
        await clickSelector('button[aria-label="Edit Bot avatar"]')
        await until(() => count('[role="dialog"] img[alt="fai"]'), 'upload editor preview')
        await click('fai', dialog)
        await until(() => count('[role="dialog"] .fai-avatar'), 'fai source preview')
        await click('Reset', dialog)
        assert.equal(await evaluate(`${dialog}.querySelector('[role="radio"][aria-checked="true"]').textContent.trim()`), 'Upload')
        assert.equal(await count('[role="dialog"] img[alt="fai"]'), 1, 'Reset restores uploaded image')
        await click('fai', dialog)
        await click('Set avatar', dialog)
        await until(() => evaluate(`!${dialog}`), 'save closes editor')
        await until(() => count('[aria-label="Open fai"] + span .fai-avatar'), 'saved fai source')
        assert.deepEqual((await invoke('bots:list')).find(bot => bot.id === chief.id).avatar, chief.avatar, 'Returning to fai preserves prior shape/color metadata')
        receipt.editor = { correctPreview: true, resetSource: true, cancelPreservedData: true, uploadPrecedence: true, savedCharacter: true }

        const baselineCanvases = await count('.fai-avatar canvas')
        for (let i = 0; i < 3; i++) {
          await clickSelector('button[aria-label="Edit Bot avatar"]')
          await until(() => count('[role="dialog"] .fai-avatar canvas'), 'remounted editor')
          await click('Cancel', dialog)
          await until(() => evaluate(`!${dialog}`), 'unmounted editor')
          assert.equal(await count('.fai-avatar canvas'), baselineCanvases, 'Remount leaked a canvas')
        }
        receipt.remountCleanup = true

        for (const theme of ['light', 'dark']) {
          await invoke('settings:update', { theme })
          await until(() => evaluate(`document.documentElement.classList.contains('dark')===${theme === 'dark'}`), theme + ' theme')
          assert(await count('[aria-label="Open fai"] + span .fai-avatar'), 'Theme switch lost fai')
          writeFileSync(join(profile, `fai-${theme}-theme.png`), (await win.webContents.capturePage()).toPNG())
        }
        receipt.themes = ['light', 'dark']

        for (let i = 0; i < 2; i++) {
          const at = Date.now() - (i === 0 ? 1_200_000 : 1_000)
          win.webContents.send('conv:entry', { entry: { id: `character-history-${i}`, conversationId: conversation.id,
            seq: i + 1, kind: 'message', author: { kind: 'bot', botId: chief.id }, text: 'Fictional character history check.',
            mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false, createdAt: at, updatedAt: at } })
        }
        await until(async () => (await count('[aria-label="fai message"] .fai-avatar')) === 2, 'fixture history')
        win.webContents.send('bot:state', { state: { botId: chief.id, conversationId: conversation.id, phase: 'thinking', updatedAt: Date.now() + 3 } })
        await until(() => count('section[aria-label="fai"] > header .fai-avatar[data-phase="thinking"]'), 'live header beside history')
        assert.equal(await count('[aria-label="fai message"] .fai-avatar[data-phase="static"]'), 2, 'Prior replies must stay still during a new task')
        win.webContents.send('bot:state', { state: { botId: chief.id, conversationId: conversation.id, phase: 'idle', updatedAt: Date.now() + 4 } })
        receipt.historyStaysStatic = true

        const specialist = await invoke('bots:create', { name: 'Character fixture specialist', avatar: { shape: 'egg', color: 'violet' } })
        await clickSelector('[aria-label="Close details"]')
        await clickSelector('[aria-label="Open Character fixture specialist"]')
        await until(() => count('section[aria-label="Character fixture specialist"] svg.fb-char'), 'specialist existing character')
        assert.equal(await count('section[aria-label="Character fixture specialist"] .fai-avatar'), 0, 'Specialist must not inherit fai identity')
        await clickSelector('button[aria-label^="Toggle details"]')
        await clickSelector('button[aria-label="Edit Bot avatar"]')
        assert.equal(await count('[role="dialog"] [aria-label="Character shape"]'), 1, 'Specialist shape editor remains available')
        assert.equal(await count('[role="dialog"] [aria-label="Character color"]'), 1, 'Specialist colors remain available')
        await click('Cancel', dialog)
        assert.deepEqual((await invoke('bots:list')).find(bot => bot.id === specialist.id).avatar, specialist.avatar)
        receipt.specialistPreserved = true
        assert.equal(protocolRegistrations, 0, 'Smoke test attempted protocol registration')
        receipt.disposableProfile = true
        receipt.protocolRegistrations = protocolRegistrations

        win.webContents.debugger.detach()
        writeFileSync(join(profile, 'fai-character-proof.json'), JSON.stringify(receipt, null, 2))
        console.log('Native fai character: identity, fixture states, motion, fallback, sizes and avatar editor passed.')
        app.quit()
      } catch (error) {
        try {
          writeFileSync(join(profile, 'fai-character-failure.png'), (await win.webContents.capturePage()).toPNG())
          writeFileSync(join(profile, 'fai-character-failure.json'), JSON.stringify({
            error: String(error), receipt,
            avatars: await evaluate(`[...document.querySelectorAll('${avatar}')].map(e=>({...e.dataset,label:e.getAttribute('aria-label')}))`)
          }, null, 2))
        } catch { /* Preserve the original assertion failure. */ }
        console.error(error)
        app.exit(1)
      }
    })
  })
  import(pathToFileURL(join(root, 'out/main/index.js')).href).catch(error => { console.error(error); app.exit(1) })
}

async function runSmoke() {
  assert.equal(process.platform, 'win32')
  const electron = process.env.FAIBOTS_SMOKE_ELECTRON || join(root, 'node_modules', 'electron', 'dist', 'electron.exe')
  assert(existsSync(electron), 'Set FAIBOTS_SMOKE_ELECTRON to an already installed Electron executable.')
  const profile = mkdtempSync(join(tmpdir(), 'faibots-character-'))
  const code = await new Promise((done, fail) => {
    const child = spawn(electron, [__filename, `--user-data-dir=${profile}`, profile], {
      stdio: 'inherit', timeout: 90_000, windowsHide: true,
      env: { ...process.env, FAIBOTS_SMOKE_ELECTRON: electron }
    })
    child.once('error', fail)
    child.once('close', done)
  })
  assert.equal(code, 0, 'Production Electron fai character check failed')
  const proof = JSON.parse(readFileSync(join(profile, 'fai-character-proof.json'), 'utf8'))
  console.log(JSON.stringify({ status: 'passed', profile, ...proof }))
}

if (process.versions.electron) runDesktop()
else runSmoke().catch(error => { console.error(error); process.exitCode = 1 })
