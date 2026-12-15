// Real Windows companion, production main/preloads/renderer and loopback model in a disposable profile.
const assert = require('node:assert/strict')
const { useProfile, finishSmoke, runElectron } = require('./fixtures/windows-electron.cjs')
const { mkdtempSync, readFileSync, statSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')
const { startFixture } = require('./fixtures/desktop-metrics-model.cjs')
const { moveCompanion } = require('./fixtures/companion-dock.cjs')
const { observeTray, checkVisibility } = require('./fixtures/companion-visibility.cjs')
const { captureRendered } = require('./fixtures/windows-renderer.cjs')
const archive = process.env.FAIBOTS_SMOKE_ASAR
const root = resolve(archive || join(__dirname, '..'))
const result = 'Done. The weekly delivery summary is ready for your team.'
const quitWorkflow = 'Queued workflow at quit'
const quitQuestion = 'Which dispatch shift should I use before quitting?'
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
  const { app, BrowserWindow, nativeTheme, Notification, screen, shell, Tray } = require('electron')
  const profile = process.argv.at(-1)
  const restore = process.argv.includes('--verify-dock')
  assert.equal(dirname(resolve(profile)), resolve(tmpdir()))
  assert(profile.startsWith(join(tmpdir(), 'faibots-companion-smoke-')) && process.argv.includes('--user-data-dir=' + profile))
  useProfile(app, profile)
  const getTray = observeTray(Tray)
  app.setAsDefaultProtocolClient = () => { throw Error('Unexpected protocol registration') }
  shell.openExternal = async () => { throw Error('Unexpected external action') }
  // Exercise the dispatch path even on runners with toasts disabled. Inspect
  // the Electron object without writing test messages to notification history.
  const notifications = []
  Notification.isSupported = () => true
  Notification.prototype.show = function () {
    notifications.push({ title: this.title, body: this.body, silent: this.silent })
  }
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
    if (count === 7 || count === 8) return 'I checked the two-bot group dispatch.'
    if (count === 9) return { name:'ask_user', args:{question:quitQuestion} }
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
        await checkVisibility({ main, popup, profile, restore, getTray })
        await invoke('settings:update', { notifications: { enabled: true, sound: false } })
        const provider = await invoke('providers:save', {kind:'openai-compatible',label:'Local demo',baseUrl:url,defaultModelId:'local-measure',enabled:true})
        const specialist = await invoke('bots:create', {name:restore?'Dock check':'Dispatch', model:{providerId:provider.id,modelId:'local-measure'}})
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
        // showInactive can finish before the renderer receives its initial state.
        await until(() => panel(restore
          ? 'document.querySelector("main")?.dataset.edge === "left"'
          : 'Boolean(document.querySelector(\'.pill\') && document.querySelector(\'[aria-label^="Open Dispatch"]\'))'
        ), 'companion contents after show')
        const area = screen.getDisplayMatching(main.getBounds()).workArea, bounds = overlay.getBounds()
        if (restore) {
          assert.deepEqual(bounds,JSON.parse(readFileSync(join(profile,'dock-smoke.json'),'utf8')),'dock restored after full process relaunch')
          assert.equal(await panel('document.querySelector("main").dataset.edge'),'left')
          first.done();server.close();finishSmoke(app);return
        }
        assert.equal(bounds.x + bounds.width, area.x + area.width)
        assert(await panel('Math.abs(document.querySelector(".pill").getBoundingClientRect().right-innerWidth)<1'),'visible capsule is flush right')
        assert.equal(bounds.y, area.y + Math.floor((area.height - bounds.height)/2))
        assert(await panel('!window.faibots && !window.require && Object.keys(window.faiCompanion).sort().join() === "back,dismiss,full,hide,move,newChat,open,openPrimary,respond,send,state,subscribe"'))
        assert(await panel('!!document.querySelector(\'.fai-avatar[aria-label="fai"] .fai-avatar__vector\')'))
        assert(await panel('!!document.querySelector(\'[aria-label^="Open Dispatch"]\')'))
        assert(await run('window.faibots.invoke("companion:new-chat").then(()=>false,()=>true)'))
        assert(await panel('window.faiCompanion.open("unknown").then(()=>false,()=>true)'))
        await panel('window.eventsSeen=[];window.faiCompanion.subscribe(s=>window.eventsSeen.push(s));true')
        const capture = async name => {
          writeFileSync(join(profile,name+'.png'), await captureRendered(overlay.webContents, name))
        }
        const theme = async (setting,dark,checkMainChat=false) => {
          if (setting) await invoke('settings:update',{theme:setting})
          const matches = 'document.documentElement.classList.contains("dark") === '+dark
          await until(()=>panel(matches),'visible compact chat follows '+(setting || 'system change'))
          assert(!main.isVisible(),'The compact chat must update without showing the main window')
          // Chromium defers media-query change events for hidden pages until they are visible again.
          if (!setting) main.showInactive()
          try { await until(()=>run(matches),'main theme follows '+(setting || 'system change on next show')) }
          finally { if (!setting) main.hide() }
          const expected = await run(`(() => {
            const probe=document.createElement('span');document.body.append(probe);
            const result=['--c-pane','--c-ink','--c-bubble-bot'].map(token=>{probe.style.backgroundColor='var('+token+')';return getComputedStyle(probe).backgroundColor});
            probe.remove();return result
          })()`)
          const colors = expression => `(${JSON.stringify(expression)}).map(selector=>{const node=document.querySelector(selector);return node&&getComputedStyle(node).backgroundColor})`
          await until(async()=> {
            const actual=await panel(colors(['.mini-chat','.mini-message.self p','.mini-message.bot p','.compose-line button','.compose-line textarea']))
            return JSON.stringify(actual)===JSON.stringify([...expected,expected[1],'rgba(0, 0, 0, 0)'])
          }, 'detached surface, messages and composer match the main app palette')
          if (checkMainChat) {
            assert.deepEqual(await run(colors(['section.bg-pane[aria-label="Dispatch"]','[data-entry-text].bg-ink','[data-entry-text].bg-bubble-bot'])),expected)
          }
          assert(!main.isVisible(),'Changing theme must not open the main chat')
        }
        await capture('fai-working')
        main.hide()
        await moveCompanion({overlay,main,area,panel,until,profile})
        await panel('document.querySelector(".add").click()')
        await until(() => panel(`document.activeElement.matches('[aria-label="New compact chat with fai"] textarea[aria-label="Message fai"]')`), 'plus during Dispatch opens a fresh fai draft')
        assert(!main.isVisible() && overlay.isFocused(), 'starting a draft keeps the workspace hidden')
        assert(await panel(`document.activeElement.value === '' && !document.querySelector('.mini-message, .full-chat')`))
        await panel(`document.querySelector('[aria-label="Back to fai"]').click()`)
        await until(() => panel(`!document.querySelector('.mini-chat') && !!document.querySelector('[aria-label^="Open Dispatch"]')`), 'Back returns to active Dispatch')
        assert(!main.isVisible(), 'cancelling a draft keeps the workspace hidden')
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
        nativeTheme.themeSource='dark'
        await theme('light',false)
        await capture('fai-detached-question-light')
        nativeTheme.themeSource='light'
        await theme('dark',true)
        await capture('fai-detached-question-dark')
        await capture('fai-detached-question')
        key('Enter')
        await until(()=>panel('!!document.querySelector(".review-link")'),'full-app permission review')
        assert(!main.isVisible())
        assert.equal(notifications.length, 1)
        assert.equal(notifications[0].title, 'Dispatch needs your OK')
        assert.equal(notifications[0].silent, true, 'Muted approvals must stay silent')
        await panel('document.querySelector(".full-chat").click()')
        await until(() => run('!!document.querySelector(\'textarea[aria-label="Message Dispatch"]\')'), 'explicit full-chat routing')
        assert(main.isVisible())
        const entries=await invoke('conv:entries',{conversationId:chat.id})
        const pending=entries.entries.find(e=>e.approval?.status==='pending')
        assert.equal(pending?.approval.toolName,'save_dashboard_card')
        main.hide()
        await invoke('approval:resolve',{approvalId:pending.approval.approvalId,decision:'allow_once'})
        await until(() => panel('document.querySelector(".excerpt")?.textContent === ' + JSON.stringify(result)), 'actual completed reply')
        assert.deepEqual(notifications.slice(1), [{ title: 'Dispatch replied', body: result, silent: true }])
        assert(await panel('window.eventsSeen.some(s=>s.items.some(i=>i.detail==="Saving a dashboard card"))'))
        assert(!(await panel('JSON.stringify(window.eventsSeen.filter(s=>!s.chat))')).includes(secretQuestion))
        assert(!main.isVisible(), 'Background completion does not raise the chat')
        await capture('fai-complete')
        await panel('document.querySelector(".activity").click()')
        await until(()=>panel('document.querySelector(".mini-log")?.textContent.includes('+JSON.stringify(result)+')'),'detached completed result')
        assert(!main.isVisible())
        await theme('light',false,true)
        await capture('fai-detached-chat-light')
        await theme('dark',true,true)
        await capture('fai-detached-chat-dark')
        await capture('fai-detached-chat')
        await theme('system',false,true)
        nativeTheme.themeSource='dark'
        await theme(null,true,true)
        nativeTheme.themeSource='light'
        await theme(null,false,true)
        nativeTheme.themeSource='system'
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
        assert.deepEqual(notifications.slice(2), [{ title: 'Dispatch replied', body: 'Open faibots to read the reply.', silent: true }])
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
        await invoke('settings:update',{background:{companionPinned:true}})
        for (let i=0;i<5;i++) await panel('window.faiCompanion.move({type:"up"})')
        await until(async()=> (await panel('window.faiCompanion.state()')).items[0]?.phase === 'recent', 'compact chat after expiry')
        await invoke('conv:reset',{conversationId:chat.id})
        await until(()=>panel('document.querySelector(".status")?.textContent === "Ready" && !document.querySelector(".mini-chat")'),'pinned launcher after reset')
        assert.equal(overlay.getBounds().height,144)
        assert(await panel('document.querySelector(".pill").getBoundingClientRect().top >= 0 && !document.body.textContent.includes('+JSON.stringify(oldReceipt)+')'))
        for (let i=0;i<4;i++) await panel('window.faiCompanion.move({type:"down"})')
        writeFileSync(join(profile,'dock-smoke.json'),JSON.stringify(overlay.getBounds()))
        await invoke('settings:update',{background:{companionPinned:false}})
        await until(()=>!popup() && panel('!document.body.textContent.includes('+JSON.stringify(oldReceipt)+')'),'cleared transcript disappears immediately')
        assert.deepEqual(await panel('window.faiCompanion.state()'),{items:[]},'Reset clears the cached reply preview and its launcher')
        const returns = await invoke('bots:create',{name:'Returns',model:{providerId:provider.id,modelId:'local-measure'}})
        const group = await invoke('conv:create-group',{title:'Dispatch desk',botIds:[specialist.id,returns.id],settings:{maxRounds:1,maxBotPosts:2,parallel:false,allowBotToBot:false}})
        await invoke('conv:send',{conversationId:group.id,text:'Please both confirm the dispatch.',mentions:[specialist.id,returns.id],mentionsEveryone:false,attachmentPaths:[],clientNonce:'group-dismiss'})
        const siblings = await until(async()=> {
          const state=await panel('window.faiCompanion.state()')
          return state.items.length===2 && state.items.every(i=>i.phase==='finished') && state.items
        },'two completed group members')
        await panel('window.faiCompanion.dismiss('+JSON.stringify(siblings[0].key)+')')
        assert.deepEqual((await panel('window.faiCompanion.state()')).items.map(i=>i.key),[siblings[1].key],'Dismissing a bot must not remove the other group member')
        await invoke('settings:update',{background:{...settings.background, activityCompanion:false, activityPreviews:false}})
        assert(overlay.isDestroyed(), 'Disabling releases the companion')
        assert.equal((await invoke('settings:get')).background.activityCompanion,false)
        // Keep an ordinary turn waiting for a person, with an automated turn queued in its same bot/chat lane.
        await send('quit-check')
        await until(async()=> (await invoke('conv:entries',{conversationId:chat.id})).entries.some(e=>
          e.text===quitQuestion && e.meta?.userQuestion?.status==='pending'),'pending question before quitting')
        const workflow = await invoke('workflows:save',{name:quitWorkflow,steps:[{id:'queued',kind:'task',name:'Dispatch check',botId:specialist.id,prompt:'Check the dispatch note.'}]})
        const queued = await invoke('workflows:start',{id:workflow.id,revision:workflow.revision,input:''})
        await until(async()=> (await invoke('conv:entries',{conversationId:chat.id})).entries.some(e=>e.trigger?.runId===queued.id),'workflow queued behind held ordinary turn')
        assert.equal(count,9,'The queued workflow must not reach the model')
        await invoke('settings:update',{background:{activityCompanion:true,companionPinned:true,keepRunning:true}})
        server.close()
        finishSmoke(app)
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

async function smoke() {
  if (archive) assert(archive.endsWith('.asar') && statSync(archive).isFile(), 'Expected a packaged application archive')
  const profile = mkdtempSync(join(tmpdir(),'faibots-companion-smoke-'))
  for (const flags of [[], ['--verify-dock']]) {
    await runElectron(__filename, profile, [...flags, profile], { stage: flags.length ? 'restore' : 'initial', timeout: 95_000 })
  }
  const { DatabaseSync } = require('node:sqlite')
  const db = new DatabaseSync(join(profile,'faibots.db'),{readOnly:true})
  try {
    assert.equal(db.prepare('select status from workflow_runs where name=?').get(quitWorkflow)?.status,'cancelled','Real app quit must settle the queued workflow')
    assert.equal(db.prepare("select json_extract(meta,'$.userQuestion.status') as status from entries where text=?").get(quitQuestion)?.status,'interrupted','Quit must release the held ordinary turn before closing the database')
  } finally { db.close() }
  console.log(JSON.stringify({status:'passed',profile,window:'fai compact chat',checks:['no passive focus theft','private preload','Ready avatar opens focused compact fai with minimized or hidden workspace','Escape and Back return to Ready without a transcript','plus opens a compact draft from Ready and during activity, cancelling creates no chat','hidden main window','compact chat history, keyboard and questions','full-chat permission review','recent launcher and individual group dismissal','mute, preview and reset privacy','light, dark and system match the main chat','queued workflow and pending question settled on quit']}))
}

if (process.versions.electron) desktop().catch(error => { console.error(error); require('electron').app.exit(1) })
else smoke().catch(error => { console.error(error); process.exitCode = 1 })
