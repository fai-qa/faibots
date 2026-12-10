// Real Windows window controls and menus, using a fresh app profile and no model calls.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {spawnSync}=require('node:child_process')
const execFile=require('node:util').promisify(require('node:child_process').execFile)
const {pathToFileURL}=require('node:url')
const {setTimeout:delay}=require('node:timers/promises')
const {renderer,until}=require('./fixtures/windows-renderer.cjs')
const root=path.resolve(__dirname,'..')

async function native() {
  const {app,Menu}=require('electron')
  const profile=process.argv.at(-1)
  assert(path.dirname(profile)===os.tmpdir()&&path.basename(profile).startsWith('faibots-titlebar-')&&process.argv.includes('--user-data-dir='+profile))
  app.setPath('userData',profile);delete process.env.ELECTRON_RENDERER_URL
  app.setAsDefaultProtocolClient=()=>{throw Error('Unexpected protocol registration')}
  app.once('browser-window-created',(_,win)=>{
    const web=win.webContents, {evaluate,invoke,click,fill,route}=renderer(web)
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
        const key=(code,modifiers=[])=>{web.sendInputEvent({type:'keyDown',keyCode:code,modifiers});web.sendInputEvent({type:'keyUp',keyCode:code,modifiers})}
        const active=()=>evaluate('document.activeElement.textContent.trim()')
        key('F10');await until(async()=>await active()==='File','F10 focuses menu')
        key('Right');await until(async()=>await active()==='Edit','arrow navigates menu')
        let opened
        const popup=Menu.prototype.popup
        Menu.prototype.popup=function(opts){opened=this;this.once('menu-will-show',()=>{receipt.menus.push(this.items.filter(i=>i.type!=='separator').map(i=>i.label||i.role))});return popup.call(this,opts)}
        async function menu(group,action) {
          opened=null
          await evaluate('[...document.querySelectorAll(\'[role="menuitem"]\')].find(b=>b.textContent==='+JSON.stringify(group)+').click()')
          await until(()=>opened,'open native '+group+' menu')
          const item=opened.items.find(i=>i.label===action||i.role?.toLowerCase()===action.toLowerCase())
          assert(item,'missing '+group+'/'+action);opened.closePopup(win)
          await delay(70)
          return item
        }
        const newChat=await menu('File','New chat');newChat.click({},win,web)
        await until(()=>evaluate('!!document.querySelector(\'section[aria-label="New chat"]\')'),'File → New chat')
        await route('Dashboard');await fill('Find cards by title','Native edit selection')
        await evaluate('document.activeElement.setSelectionRange(2,2)')
        key('F10');await until(async()=>await active()==='File','menu after editing')
        const select=await menu('Edit','selectAll');select.click({},win,web)
        await until(()=>evaluate('document.activeElement.value==="Native edit selection" && document.activeElement.selectionStart===0 && document.activeElement.selectionEnd===21'),'native Edit → Select All preserves the editor')
        const zoom=await menu('View','resetZoom');assert.equal(zoom.role.toLowerCase(),'resetzoom')
        const maximize=await menu('Window','Maximize');maximize.click({},win,web)
        await until(()=>win.isMaximized(),'native maximize');win.unmaximize();await until(()=>!win.isMaximized(),'native restore')
        Menu.prototype.popup=popup
        await route('Analytics');await click('Back in workspace')
        await until(()=>evaluate('document.querySelector("main h1").textContent==="Dashboard"'),'workspace back')
        await click('Forward in workspace');await until(()=>evaluate('document.querySelector("main h1").textContent==="Analytics"'),'workspace forward')
        await click('Open command menu');await until(()=>evaluate('!!document.querySelector(\'[role="dialog"]\')'),'command menu')
        key('Escape')
        for(const theme of ['light','dark']){
          await invoke('settings:update',{theme})
          await until(()=>evaluate('document.documentElement.classList.contains("dark")==='+String(theme==='dark')),'color scheme '+theme)
          const color=await evaluate('getComputedStyle(document.querySelector(".fai-window-bar")).backgroundColor')
          assert.equal(color,theme==='dark'?'rgb(0, 0, 0)':'rgb(244, 245, 246)')
          receipt.themes.push({theme,color})
          await evaluate('document.activeElement?.blur()')
          await delay(150)
          const r=await evaluate('(()=>{const r=navigator.windowControlsOverlay.getTitlebarAreaRect();return {drag:r.width-12,max:r.width+(innerWidth-r.width)/2,viewport:innerWidth}})()')
          const args=['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(root,'tests/fixtures/titlebar-native.ps1'),
            '-WindowHandle',String(win.getNativeWindowHandle().readBigUInt64LE()),'-ViewportWidth',String(r.viewport),'-DragX',String(r.drag),'-MaximizeX',String(r.max),
            '-Screenshot',path.join(profile,'titlebar-'+theme+'.png')]
          if(theme==='dark')args.push('-DoubleClick')
          const hit=await execFile('powershell.exe',args,{encoding:'utf8',windowsHide:true,timeout:10000})
          receipt.windowsHitMap=JSON.parse(hit.stdout)
          assert.deepEqual(receipt.windowsHitMap,{caption:2,maximize:9},'native draggable caption and snap-enabled maximize control')
        }
        await until(()=>win.isMaximized(),'Windows handles a non-client title bar double click')
        win.unmaximize();await until(()=>!win.isMaximized(),'restore for smaller window')
        win.setSize(900,650)
        await until(()=>evaluate('innerWidth<=900'),'smaller Windows viewport')
        const buttonsFit=()=>evaluate('(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(), overlay=navigator.windowControlsOverlay.getTitlebarAreaRect();return r(".fai-window-command").left>=r(".fai-window-history").right && r(".fai-window-command").right<=overlay.right})()')
        assert(await buttonsFit(),'menu, history, commands and caption controls fit the compact window')
        web.setZoomFactor(1.5);await until(()=>evaluate('innerWidth<=600'),'150% zoom')
        assert(await buttonsFit(),'all title bar controls fit at 150% zoom')
        receipt.checks=['F10 and arrow menu navigation','Native Edit > Select All retains editor focus','File > New chat','Workspace back/forward','Command menu','Maximize and restore','Windows double-click caption','900px and 150% zoom layout']
        fs.writeFileSync(path.join(profile,'receipt.json'),JSON.stringify(receipt,null,2))
        console.log(JSON.stringify({profile,...receipt}));app.exit(0)
      }catch(e){console.error(e);fs.writeFileSync(path.join(profile,'failure.png'),(await web.capturePage()).toPNG());app.exit(1)}
    })
  })
  await import(pathToFileURL(path.join(root,'out/main/index.js')).href)
}
if(process.versions.electron)native().catch(e=>{console.error(e);require('electron').app.exit(1)})
else {
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'faibots-titlebar-'))
  const bin=process.env.FAIBOTS_SMOKE_ELECTRON||path.join(root,'node_modules/electron/dist/electron.exe')
  const run=spawnSync(bin,[__filename,'--user-data-dir='+profile,profile],{env:{...process.env,CODEX_HOME:path.join(profile,'codex-fixture')},stdio:'inherit',windowsHide:true,timeout:65000})
  if(run.error)throw run.error
  assert.equal(run.status,0,'Native evidence in '+profile)
}
