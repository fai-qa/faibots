// Real Windows companion, production main/preloads/renderer and loopback model in a disposable profile.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')
const { startFixture } = require('./fixtures/desktop-metrics-model.cjs')
const root = resolve(__dirname, '..')
const result = 'Done. The weekly delivery summary is ready for your team.'
const secretQuestion = 'Which loading dock should I use for this week’s deliveries?'
const release = () => { let done; const wait = new Promise(resolve => { done = resolve }); return { wait, done } }

async function until(check, label) {
  for (let i = 0; i < 160; i++) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error('Timed out waiting for ' + label)
}

async function desktop() {
  const { app, BrowserWindow, screen, shell } = require('electron')
  const profile = process.argv.at(-1)
  assert.equal(dirname(resolve(profile)), resolve(tmpdir()))
  assert(profile.startsWith(join(tmpdir(), 'faibots-companion-smoke-')) && process.argv.includes('--user-data-dir=' + profile))
  app.setPath('userData', profile)
  app.setAsDefaultProtocolClient = () => { throw Error('Unexpected protocol registration') }
  shell.openExternal = async () => { throw Error('Unexpected external action') }
  delete process.env.ELECTRON_RENDERER_URL
  const first = release(), second = release()
  let count = 0
  const { url, server } = await startFixture(async messages => {
    count++
    if (count === 1) { await first.wait; return { name:'ask_user', args:{ question:secretQuestion, options:['East dock','West dock'] } } }
    if (count === 2) { assert(JSON.stringify(messages.at(-1)).includes('East dock, bay 3.')); return { name:'save_dashboard_card', args:{ title:'Delivery note', content:{kind:'note',text:'Weekly delivery verified.'} } } }
    if (count === 3) return result
    if (count === 4) { assert(JSON.stringify(messages.at(-1)).includes('Check our return lane.')); return {name:'ask_user',args:{question:'Which lane should the return use?',options:['Green','Gold']}} }
    if (count === 5) { assert(JSON.stringify(messages.at(-1)).includes('Green')); await second.wait; return 'Confidential alternate preview.' }
    if (count === 6) return 'Remove this dispatch receipt when the conversation is cleared.'
    throw new Error('Unexpected model request ' + count)
  })
  app.once('browser-window-created', (_event, main) => {
    const view = main.webContents
    const run = code => view.executeJavaScript(code)
    const invoke = (channel, req) => run('window.faibots.invoke(' + JSON.stringify(channel) + ',' + JSON.stringify(req) + ')')
    const popup = () => BrowserWindow.getAllWindows().find(w => w !== main && w.webContents.getURL().endsWith('companion.html') && w.isVisible())
    view.once('did-finish-load', async () => {
      try {
        await until(() => run('Boolean(document.querySelector(\'textarea[aria-label="Message fai"]\'))'), 'initial chat')
        const provider = await invoke('providers:save', {kind:'openai-compatible',label:'Local demo',baseUrl:url,defaultModelId:'local-measure',enabled:true})
        const specialist = await invoke('bots:create', {name:'Dispatch', model:{providerId:provider.id,modelId:'local-measure'}})
        const chat = await invoke('conv:open-dm', {botId:specialist.id})
        const send = nonce => invoke('conv:send', {conversationId:chat.id,text:'Prepare a delivery note for this week.',mentions:[],mentionsEveryone:false,attachmentPaths:[],clientNonce:nonce})
        main.show(); main.focus()
        const focused = BrowserWindow.getFocusedWindow()
        await send('1')
        const overlay = await until(popup, 'floating Windows window')
        assert(!overlay.isFocused(), 'Showing the companion must never activate it')
        if (focused) assert.equal(BrowserWindow.getFocusedWindow(), focused)
        const panel = code => overlay.webContents.executeJavaScript(code)
        const prefs = overlay.webContents.getLastWebPreferences()
        assert(prefs.contextIsolation && prefs.sandbox && !prefs.nodeIntegration)
        assert(overlay.isAlwaysOnTop())
        const area = screen.getDisplayMatching(main.getBounds()).workArea, bounds = overlay.getBounds()
        assert.equal(bounds.x + bounds.width, area.x + area.width - 8)
        assert.equal(bounds.y, area.y + Math.floor((area.height - bounds.height)/2))
        assert(await panel('!window.faibots && !window.require && Object.keys(window.faiCompanion).sort().join() === "back,dismiss,full,newChat,open,respond,send,state,subscribe"'))
        assert(await panel('!!document.querySelector(\'.fai-avatar[aria-label="fai"] .fai-avatar__vector\')'))
        assert(await panel('!!document.querySelector(\'[aria-label^="Open Dispatch"]\')'))
        assert(await run('window.faibots.invoke("companion:new-chat").then(()=>false,()=>true)'))
        assert(await panel('window.faiCompanion.open("unknown").then(()=>false,()=>true)'))
        await panel('window.eventsSeen=[];window.faiCompanion.subscribe(s=>window.eventsSeen.push(s));true')
        const capture = async name => {
          await delay(350)
          await overlay.webContents.capturePage()
          await delay(150)
          writeFileSync(join(profile,name+'.png'), (await overlay.webContents.capturePage()).toPNG())
        }
        await capture('fai-working')
        await panel('document.querySelector(".add").click()')
        await until(() => run('!!document.querySelector(\'section[aria-label="New chat"]\')'), 'new chat action')
        main.hide()
        first.done()
        await until(() => panel('document.body.textContent.includes("Waiting for your answer")'), 'held question')
        assert(!(await panel('document.body.textContent')).includes(secretQuestion))
        await capture('fai-question')
        await panel('document.querySelector(".activity").click()')
        await until(() => panel('!!document.querySelector(\'[aria-label="Compact chat with Dispatch"]\')'), 'detached specialist chat')
        assert(!main.isVisible() && overlay.isFocused(),'An explicit character click focuses only the detached chat')
        assert((await panel('document.querySelector(".mini-log").textContent')).includes(secretQuestion))
        const itemKey = (await panel('window.faiCompanion.state()')).chat.key
        assert(await panel('window.faiCompanion.respond('+JSON.stringify(itemKey)+',"someone-elses-question","answer").then(()=>false,()=>true)'))
        const type = async (name,value) => {
          await until(()=>panel('Boolean(document.querySelector('+JSON.stringify('textarea[aria-label="'+name+'"]')+'))'),'input '+name)
          await panel('document.querySelector('+JSON.stringify('textarea[aria-label="'+name+'"]')+').focus()')
          await overlay.webContents.insertText(value)
        }
        const key = k => {
          overlay.webContents.sendInputEvent({type:'keyDown',keyCode:k})
          if (k === 'Enter') overlay.webContents.sendInputEvent({type:'char',keyCode:'\r'})
          overlay.webContents.sendInputEvent({type:'keyUp',keyCode:k})
        }
        await type('Your answer','East dock, bay 3.')
        await capture('fai-detached-question')
        key('Enter')
        await until(()=>panel('!!document.querySelector(".review-link")'),'full-app permission review')
        assert(!main.isVisible())
        await panel('document.querySelector(".full-chat").click()')
        await until(() => run('!!document.querySelector(\'textarea[aria-label="Message Dispatch"]\')'), 'explicit full-chat routing')
        assert(main.isVisible())
        const entries=await invoke('conv:entries',{conversationId:chat.id})
        const pending=entries.entries.find(e=>e.approval?.status==='pending')
        assert.equal(pending?.approval.toolName,'save_dashboard_card')
        main.hide()
        await invoke('approval:resolve',{approvalId:pending.approval.approvalId,decision:'allow_once'})
        await until(() => panel('document.querySelector(".excerpt")?.textContent === ' + JSON.stringify(result)), 'actual completed reply')
        assert(await panel('window.eventsSeen.some(s=>s.items.some(i=>i.detail==="Saving a dashboard card"))'))
        assert(!(await panel('JSON.stringify(window.eventsSeen.filter(s=>!s.chat))')).includes(secretQuestion))
        assert(!main.isVisible(), 'Background completion does not raise the chat')
        await capture('fai-complete')
        await panel('document.querySelector(".activity").click()')
        await until(()=>panel('document.querySelector(".mini-log")?.textContent.includes('+JSON.stringify(result)+')'),'detached completed result')
        assert(!main.isVisible())
        await capture('fai-detached-chat')
        key('Escape')
        await until(()=>panel('!document.querySelector(".mini-chat")'),'keyboard back')
        await until(()=>panel('document.querySelector(\'.status[data-phase="recent"]\') !== null'),'recent launcher after preview expiry')
        assert(!main.isVisible())
        assert(await panel('window.faiCompanion.send('+JSON.stringify(itemKey)+',"arbitrary","not-valid").then(()=>false,()=>true)'))
        overlay.focus()
        await panel('document.querySelector(".activity").focus()')
        assert(await panel('document.activeElement.matches(".activity")'))
        key('Enter')
        await until(()=>panel('!!document.querySelector(".mini-chat")'),'keyboard opens recent conversation')
        const settings = await invoke('settings:get')
        await invoke('settings:update',{background:{...settings.background, activityPreviews:false}})
        await type('Message Dispatch','Check our return lane.')
        key('Enter')
        await until(()=>panel('document.querySelector(".mini-log")?.textContent.includes("Which lane should the return use?")'),'normal composer dispatch')
        await panel('[...document.querySelectorAll(".mini-options button")].find(b=>b.textContent==="Green").click()')
        await until(()=>panel('!document.querySelector(".mini-options")'),'choice submitted')
        await panel('document.querySelector(\'[aria-label="Back to fai"]\').click()')
        assert(!main.isVisible())
        second.done()
        await until(() => panel('document.querySelector(".excerpt")?.textContent === "Reply ready"'), 'completion with previews disabled')
        assert(!(await panel('document.body.textContent')).includes('Confidential'))
        await invoke('bots:update',{id:specialist.id,patch:{notify:false}})
        await until(()=>!popup(),'muted bot disappears from desktop')
        await invoke('bots:update',{id:specialist.id,patch:{notify:true}})
        await until(popup,'restored recent launcher')
        await panel('document.querySelector(\'[aria-label="Dismiss companion"]\').click()')
        await until(() => !popup(), 'explicit launcher dismissal')
        await invoke('settings:update',{background:{...settings.background, activityPreviews:true}})
        await send('reset-check')
        const oldReceipt = 'Remove this dispatch receipt when the conversation is cleared.'
        await until(()=>panel('document.querySelector(".excerpt")?.textContent === '+JSON.stringify(oldReceipt)),'new reply preview before reset')
        await panel('document.querySelector(".activity").click()')
        await until(()=>panel('document.querySelector(".mini-log")?.textContent.includes('+JSON.stringify(oldReceipt)+')'),'open transcript before reset')
        await invoke('conv:reset',{conversationId:chat.id})
        await until(()=>!popup() && panel('!document.body.textContent.includes('+JSON.stringify(oldReceipt)+')'),'cleared transcript disappears immediately')
        assert.deepEqual(await panel('window.faiCompanion.state()'),{items:[]},'Reset clears the cached reply preview and its launcher')
        await invoke('settings:update',{background:{...settings.background, activityCompanion:false, activityPreviews:false}})
        assert(overlay.isDestroyed(), 'Disabling releases the companion')
        assert.equal((await invoke('settings:get')).background.activityCompanion,false)
        assert.equal(count,6)
        console.log(JSON.stringify({status:'passed',profile,window:'fai compact chat',checks:['no passive focus theft','private preload','hidden main window','anchored compact chat','bounded live history','real keyboard send','real question text and choice','full-chat permission review','recent launcher after preview expiry','explicit dismissal','mute and preview privacy']}))
        server.close()
        app.quit()
      } catch (error) {
        console.error(error)
        const w = popup()
        if (w) writeFileSync(join(profile,'failure.txt'), await w.webContents.executeJavaScript('document.body.innerText').catch(()=>''))
        server.close()
        app.exit(1)
      }
    })
  })
  await import(pathToFileURL(join(root,'out/main/index.js')).href)
}

if (process.versions.electron) desktop().catch(error => { console.error(error); require('electron').app.exit(1) })
else {
  const electron = process.env.FAIBOTS_SMOKE_ELECTRON || join(root,'node_modules/electron/dist/electron.exe')
  const profile = mkdtempSync(join(tmpdir(),'faibots-companion-smoke-'))
  const codexHome = join(profile,'disposable-codex')
  mkdirSync(codexHome)
  writeFileSync(join(codexHome,'config.toml'),'cli_auth_credentials_store = "ephemeral"\ncheck_for_update_on_startup = false\n')
  const child = spawnSync(electron,[__filename,'--user-data-dir='+profile,profile],{stdio:'inherit',windowsHide:true,timeout:95_000, env:{...process.env,FAIBOTS_SMOKE_ELECTRON:electron,CODEX_HOME:codexHome}})
  if (child.error) throw child.error
  assert.equal(child.status,0,'Native companion evidence in '+profile)
}
