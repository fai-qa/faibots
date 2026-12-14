// Real Windows window controls and menus, using a fresh app profile and no model calls.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const { spawn } = require('node:child_process')
const { useProfile, finishSmoke, runElectron } = require('./fixtures/windows-electron.cjs')
const {createInterface}=require('node:readline')
const {pathToFileURL}=require('node:url')
const {renderer,until}=require('./fixtures/windows-renderer.cjs')
const root=path.resolve(__dirname,'..')

// Keep Electron's main thread free to answer PrintWindow and WM_NCHITTEST.
// The process deadline also covers cold PowerShell startup, Add-Type and capture.
async function checkThemes(win, profile, receipt, { invoke, evaluate }) {
  const started = performance.now()
  const child = spawn(process.env.FAIBOTS_SMOKE_POWERSHELL || 'powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'fixtures/titlebar-native.ps1'),
    '-WindowHandle', String(win.getNativeWindowHandle().readBigUInt64LE()),
    '-OwnerProcessId', String(process.pid), '-OutputDirectory', profile
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'], timeout: 45_000 })
  let failure
  child.on('error', error => { failure = error })
  child.stdin.on('error', error => { failure ??= error })
  const closed = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })))
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  try {
    for (const theme of ['light', 'dark']) {
      await invoke('settings:update', { theme })
      const color = theme === 'dark' ? 'rgb(0, 0, 0)' : 'rgb(244, 245, 246)'
      await until(() => evaluate(`document.documentElement.classList.contains("dark") === ${theme === 'dark'} &&
        getComputedStyle(document.querySelector(".fai-window-bar")).backgroundColor === "${color}"`), 'title bar color ' + theme)
      const layout = await evaluate(`new Promise(resolve => {
        document.activeElement?.blur()
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const r = navigator.windowControlsOverlay.getTitlebarAreaRect()
          resolve({ drag: r.width - 12, max: r.width + (innerWidth - r.width) / 2, viewport: innerWidth })
        }))
      })`)
      child.stdin.write(JSON.stringify({ theme, ...layout }) + '\n')
      const reply = await lines.next()
      const elapsed = Math.round(performance.now() - started)
      if (reply.done) {
        const { code, signal } = await closed
        throw failure ?? new Error(`Native ${theme} probe stopped after ${elapsed}ms (${signal ?? code})`)
      }
      const hit = JSON.parse(reply.value)
      assert.deepEqual(hit, { caption: 2, maximize: 9 }, theme + ' draggable caption and snap-enabled maximize control')
      receipt.themes.push({ theme, color, hit, elapsed })
      receipt.windowsHitMap = hit
    }
    child.stdin.end()
    const { code, signal } = await closed
    if (failure) throw failure
    assert.equal(code, 0, 'Native probe failed: ' + (signal ?? code))
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
  }
}

async function native() {
  const {app,Menu}=require('electron')
  const profile=process.argv.at(-1)
  assert(path.dirname(profile)===os.tmpdir()&&path.basename(profile).startsWith('faibots-titlebar-')&&process.argv.includes('--user-data-dir='+profile))
  useProfile(app, profile);delete process.env.ELECTRON_RENDERER_URL
  app.setAsDefaultProtocolClient=()=>{throw Error('Unexpected protocol registration')}
  app.once('browser-window-created',(_,win)=>{
    const web=win.webContents, {evaluate,invoke,click,fill,route}=renderer(web)
    web.setBackgroundThrottling(false)
    web.once('did-finish-load',async()=>{
      const receipt={menus:[],themes:[]}
      try {
        await until(()=>evaluate('Boolean(document.querySelector(\'textarea[aria-label="Message fai"]\'))'),'desktop startup')
        await invoke('settings:update',{userName:'Operations'})
        win.show();win.focus()
        assert(!win.isMenuBarVisible(),'Windows must show a single title/menu bar')
        const overlay=await evaluate('(()=>{const o=navigator.windowControlsOverlay,r=o.getTitlebarAreaRect();return {visible:o.visible,x:r.x,y:r.y,width:r.width,height:r.height,innerWidth}})()')
        assert(overlay.visible&&overlay.width>400&&overlay.width<overlay.innerWidth-70&&overlay.height>=28)
        receipt.nativeOverlay=overlay
        receipt.scale=await evaluate('devicePixelRatio')
        const key=(code,modifiers=[])=>{web.sendInputEvent({type:'keyDown',keyCode:code,modifiers});web.sendInputEvent({type:'keyUp',keyCode:code,modifiers})}
        const active=()=>evaluate('document.activeElement.textContent.trim()')
        key('F10');await until(async()=>await active()==='File','F10 focuses menu')
        key('Right');await until(async()=>await active()==='Edit','arrow navigates menu')
        let opened
        const popup=Menu.prototype.popup
        Menu.prototype.popup=function(opts){
          const state = { menu: this, shown: false, closed: false }
          opened = state
          this.once('menu-will-show', () => {
            state.shown = true
            receipt.menus.push(this.items.filter(i=>i.type!=='separator').map(i=>i.label||i.role))
          })
          this.once('menu-will-close', () => { state.closed = true })
          return popup.call(this,opts)
        }
        async function menu(group,action) {
          opened=null
          await evaluate('[...document.querySelectorAll(\'[role="menuitem"]\')].find(b=>b.textContent==='+JSON.stringify(group)+').click()')
          const state=await until(()=>opened?.shown && opened,'open native '+group+' menu')
          const item=state.menu.items.find(i=>i.label===action||i.role?.toLowerCase()===action.toLowerCase())
          assert(item,'missing '+group+'/'+action)
          if (!state.closed) state.menu.closePopup(win)
          await until(()=>state.closed,'close native '+group+' menu')
          return item
        }
        const newChat=await menu('File','New chat');newChat.click({},win,web)
        await until(()=>evaluate('!!document.querySelector(\'section[aria-label="New chat"]\')'),'File → New chat')
        await route('Dashboard');await fill('Find cards by title','Native edit selection')
        await evaluate('document.activeElement.setSelectionRange(2,2)')
        key('F10');await until(async()=>await active()==='File','menu after editing')
        const select=await menu('Edit','selectAll');select.click({},win,web)
        await until(()=>evaluate('document.activeElement.value==="Native edit selection" && document.activeElement.selectionStart===0 && document.activeElement.selectionEnd===21'),'native Edit → Select All preserves the editor')
        const modes=async()=> (await menu('View','Show fai on desktop')).submenu.items
        const choices=await modes()
        assert.deepEqual(choices.map(item=>item.label), ['Always','During activity','Off'])
        assert.deepEqual(choices.map(item=>item.checked), [false,true,false])
        choices[0].click({},win,web)
        await until(async()=>(await invoke('settings:get')).background.companionPinned, 'View pins fai')
        await invoke('settings:update',{background:{activityCompanion:false,companionPinned:false}})
        const updated=await modes()
        assert.deepEqual(updated.map(item=>item.checked), [false,false,true], 'View refreshes choices set elsewhere')
        updated[1].click({},win,web)
        const zoom=await menu('View','resetZoom');assert.equal(zoom.role.toLowerCase(),'resetzoom')
        const maximize=await menu('Window','Maximize');maximize.click({},win,web)
        await until(()=>win.isMaximized(),'native maximize');win.unmaximize();await until(()=>!win.isMaximized(),'native restore')
        Menu.prototype.popup=popup
        await route('Analytics');await click('Back in workspace')
        await until(()=>evaluate('document.querySelector("main h1").textContent==="Dashboard"'),'workspace back')
        await click('Forward in workspace');await until(()=>evaluate('document.querySelector("main h1").textContent==="Analytics"'),'workspace forward')
        await click('Open command menu');await until(()=>evaluate('!!document.querySelector(\'[role="dialog"]\')'),'command menu')
        key('Escape')
        await checkThemes(win,profile,receipt,{invoke,evaluate})
        await until(()=>win.isMaximized(),'Windows handles a non-client title bar double click')
        win.unmaximize();await until(()=>!win.isMaximized(),'restore for smaller window')
        // Windows rounds the frame and content bounds separately at fractional
        // DPI. A 900 DIP window can report 902 CSS pixels at 125% scaling.
        const waitForWidth = (target, tolerance, label) => until(async () => {
          const width = await evaluate('innerWidth')
          return Math.abs(width - target) <= tolerance && width
        }, label)
        win.setSize(900,650)
        receipt.compactWidth = await waitForWidth(900, 2, 'smaller Windows viewport')
        const buttonsFit=()=>evaluate('(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(), overlay=navigator.windowControlsOverlay.getTitlebarAreaRect();return r(".fai-window-command").left>=r(".fai-window-history").right && r(".fai-window-command").right<=overlay.right})()')
        assert(await buttonsFit(),'menu, history, commands and caption controls fit the compact window')
        web.setZoomFactor(1.5)
        receipt.zoomedWidth = await waitForWidth(receipt.compactWidth / 1.5, 1, '150% zoom')
        assert(await buttonsFit(),'all title bar controls fit at 150% zoom')
        receipt.checks=['F10 and arrow menu navigation','Native Edit > Select All retains editor focus','File > New chat','Workspace back/forward','Command menu','Maximize and restore','Windows double-click caption','900px and 150% zoom layout']
        fs.writeFileSync(path.join(profile,'receipt.json'),JSON.stringify(receipt,null,2))
        console.log(JSON.stringify({profile,...receipt}));finishSmoke(app, true)
      }catch(e){console.error(e);fs.writeFileSync(path.join(profile,'failure.png'),(await web.capturePage()).toPNG());app.exit(1)}
    })
  })
  await import(pathToFileURL(path.join(root,'out/main/index.js')).href)
}
async function smoke() {
  for (const scale of [undefined, 1.25]) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'faibots-titlebar-'))
    const args = scale ? ['--force-device-scale-factor=' + scale, profile] : [profile]
    await runElectron(__filename, profile, args, { timeout: 100_000, stage: scale ? '125% scaling' : 'system scaling' })
    const receipt = JSON.parse(fs.readFileSync(path.join(profile, 'receipt.json'), 'utf8'))
    assert.equal(receipt.themes.length, 2)
    if (scale) assert.equal(receipt.scale, scale, 'Electron must apply fractional scaling')
  }
}

if(process.versions.electron)native().catch(e=>{console.error(e);require('electron').app.exit(1)})
else smoke().catch(error => { console.error(error); process.exitCode = 1 })
