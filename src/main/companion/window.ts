import { app, BrowserWindow, ipcMain, screen, type IpcMainInvokeEvent, type Point, type Rectangle } from 'electron'
import { join } from 'node:path'
import type { AppSettings, BotLiveState } from '@shared/domain'
import type { EventMap } from '@shared/ipc'
import type { CompanionDockView, CompanionMove } from '@shared/activity-companion'
import { CompanionActivity, companionSnapshot } from './model'
import { centered, dockAt, dockLayout, readDock, writeDock, type DockSetting } from './dock'
import type { CompanionChatService } from './chat'

interface CompanionOptions {
  chat: CompanionChatService
  main: () => BrowserWindow | null
  live: () => BotLiveState[]
  name: (botId: string) => string | undefined
  reply: (ids: EventMap['turn:replied']) => { text?: string; unread: number } | undefined
  open: (conversationId: string | null) => void
  devUrl?: string
}

/** The dedicated sender can act only on a currently offered chat that the person opened. */
export function createActivityCompanion(opts: CompanionOptions) {
  let win: BrowserWindow | undefined
  let enabled = false, disposed = false, ready = false
  let theme: AppSettings['theme'] = 'system'
  let allowPreviews = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let expiryTimer: ReturnType<typeof setTimeout> | undefined
  let releaseTimer: ReturnType<typeof setTimeout> | undefined
  let current = companionSnapshot([], opts.name, Date.now())
  let displayId: number | undefined
  const dockPath = join(app.getPath('userData'), 'companion-dock.json')
  let dock = readDock(dockPath)
  let dockView: CompanionDockView = {side:'right',offset:0}
  let pointerOnHandle = false
  let drag: {start:Point; bounds:Rectangle; centerY:number} | undefined
  let delivered = ''
  const activity = new CompanionActivity()
  let expanded = false
  let opened: { key: string; botId: string; conversationId: string } | undefined
  const dismissed = new Set<string>()

  function currentDisplay() {
    const displays = screen.getAllDisplays()
    const pinned = displays.find(item => item.id === dock?.displayId)
    if (pinned) return pinned
    const main = opts.main()
    return main && !main.isDestroyed() && main.isVisible() && !main.isMinimized()
      ? screen.getDisplayMatching(main.getBounds())
      : displays.find(item => item.id === displayId) ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  }
  function reposition() {
    if (!win || win.isDestroyed() || drag) return
    const display = currentDisplay()
    displayId = display.id
    const {bounds,view} = dockLayout(display.workArea, expanded, !!opened, dock ?? centered)
    dockView = view
    const before = win.getBounds()
    if (before.x !== bounds.x || before.y !== bounds.y || before.width !== bounds.width || before.height !== bounds.height) win.setBounds(bounds)
  }

  function destroyWindow() {
    drag = undefined
    pointerOnHandle = false
    clearTimeout(timer); timer = undefined
    clearTimeout(releaseTimer); releaseTimer = undefined
    ready = false; delivered = ''; opened = undefined
    const target = win
    win = undefined
    if (target && !target.isDestroyed()) target.destroy()
  }

  function visible() {
    if (!enabled || disposed || !current.snapshot.items.length || !win || !ready) return
    clearTimeout(releaseTimer); releaseTimer = undefined
    if (!win.isVisible()) reposition()
    current.snapshot.dock = dockView
    const next = JSON.stringify(current.snapshot)
    if (delivered !== next) { delivered = next; win.webContents.send('companion:changed', current.snapshot) }
    if (!win.isVisible()) {
      win.showInactive()
      win.setAlwaysOnTop(true, 'pop-up-menu')
    }
  }

  function createWindow() {
    if (win || disposed || !enabled || !current.snapshot.items.length) return
    const target = new BrowserWindow({
      width: 76, height: 144, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
      title: 'fai activity', alwaysOnTop: true, skipTaskbar: true, hasShadow: false, resizable: false,
      fullscreenable: false, minimizable: false, maximizable: false, autoHideMenuBar: true,
      webPreferences: { preload: join(__dirname, '../preload/companion.cjs'), partition: 'fai-activity-companion',
        sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, webviewTag: false }
    })
    win = target; ready = false; delivered = ''
    target.setContentProtection(true)
    reposition()
    target.webContents.session.setPermissionRequestHandler((_contents, _permission, reply) => reply(false))
    target.webContents.session.setPermissionCheckHandler(() => false)
    target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    target.webContents.on('will-navigate', event => event.preventDefault())
    target.webContents.on('will-attach-webview', event => event.preventDefault())
    target.on('closed', () => { if (win === target) { win = undefined; ready = false; delivered = '' } })
    const loading = opts.devUrl ? target.loadURL(new URL('companion.html', opts.devUrl).href) : target.loadFile(join(__dirname, '../renderer/companion.html'))
    void loading.catch(() => { if (win === target) destroyWindow() })
  }

  function refresh() {
    if (disposed || !enabled) return
    current = companionSnapshot(opts.live(), opts.name, Date.now(), activity)
    current.snapshot.items = current.snapshot.items.filter(item => {
      const [botId, id] = JSON.parse(item.key) as [string,string]
      if (!dismissed.has(item.key) && opts.chat.available(botId,id)) return true
      current.targets.delete(item.key)
      return false
    })
    if (opened) {
      if (opts.chat.available(opened.botId,opened.conversationId) && !dismissed.has(opened.key)) {
        current.snapshot.chat = opts.chat.read(opened.key,opened.botId,opened.conversationId)
        current.targets.set(opened.key,opened.conversationId)
        if (!current.snapshot.items.some(i => i.key === opened!.key)) current.snapshot.items.push({ key:opened.key,name:current.snapshot.chat.title,phase:'recent' })
      } else { opened = undefined; reposition() }
    }
    if (current.snapshot.items.length) current.snapshot.theme = theme
    const wide = current.snapshot.items.some(item => item.detail || item.phase === 'finished')
    if (expanded !== wide) { expanded = wide; reposition() }
    clearTimeout(expiryTimer)
    if (current.expiresAt !== undefined) expiryTimer = setTimeout(refresh, Math.max(1, current.expiresAt - Date.now()))
    if (!current.snapshot.items.length) {
      drag = undefined
      clearTimeout(timer); timer = undefined
      if (win) {
        if (ready && delivered) win.webContents.send('companion:changed', { items: [] })
        win.hide(); delivered = ''
        if (!releaseTimer) releaseTimer = setTimeout(destroyWindow, 15_000)
      }
      return
    }
    clearTimeout(releaseTimer); releaseTimer = undefined
    if (win) { visible(); return }
    if (!timer) timer = setTimeout(() => { timer = undefined; createWindow() }, 350)
  }

  function own(event: IpcMainInvokeEvent) {
    if (!enabled || disposed || !win || win.isDestroyed() || event.sender !== win.webContents ||
        !event.senderFrame || event.senderFrame !== event.sender.mainFrame) throw new Error('Activity companion unavailable.')
  }
  ipcMain.handle('companion:state', event => { own(event); ready = true; refresh(); return current.snapshot })
  function remember(next: DockSetting) {
    dock = next
    reposition(); visible()
    writeDock(dockPath,next)
  }
  ipcMain.handle('companion:move', (event, action: CompanionMove) => {
    own(event)
    if (!win?.isVisible() || !current.snapshot.items.length || !action || typeof action !== 'object') return
    if (action.type === 'enter') {
      // A mouse press on an inactive draggable surface must not activate its native window.
      pointerOnHandle = true
      if (!win.isFocused()) win.setFocusable(false)
      return
    }
    if (action.type === 'leave') {
      pointerOnHandle = false
      if (!drag) win.setFocusable(true)
      return
    }
    if (action.type === 'cancel') { drag=undefined; win.setFocusable(true); reposition(); visible(); return }
    if (action.type === 'start' || action.type === 'move' || action.type === 'finish') {
      const {x,y} = action
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || Math.abs(x)>1_000_000 || Math.abs(y)>1_000_000) throw Error('Invalid desktop position.')
      if (action.type === 'start') {
        const bounds = win.getBounds()
        drag = {start:{x,y},bounds,centerY:bounds.y+bounds.height/2+dockView.offset}
        return
      }
      if (!drag) return
      const dx = x-drag.start.x, dy = y-drag.start.y
      if (action.type === 'move') {
        win.setPosition(drag.bounds.x+dx,drag.bounds.y+dy)
        return
      }
      const centerY = drag.centerY+dy
      drag=undefined
      if (!pointerOnHandle) win.setFocusable(true)
      const display = screen.getDisplayNearestPoint({x,y})
      remember(dockAt(display.workArea,display.id,x,centerY))
      return
    }
    if (!['left','right','up','down','center'].includes(action.type)) throw Error('Unknown companion move.')
    drag=undefined
    const previous = dock ?? centered
    remember({ displayId:currentDisplay().id, side:action.type==='left'||action.type==='right' ? action.type : previous.side,
      fraction:action.type==='center' ? .5 : Math.min(1,Math.max(0,previous.fraction+(action.type==='up' ? -.1 : action.type==='down' ? .1 : 0))) })
  })
  function target(key: unknown, selected = false) {
    refresh()
    const conversationId = typeof key === 'string' && current.targets.get(key)
    if (typeof key !== 'string' || !conversationId || (selected && opened?.key !== key)) throw Error('This chat is unavailable here.')
    const [botId] = JSON.parse(key) as [string,string]
    if (!opts.chat.available(botId,conversationId)) throw Error('This chat is unavailable here.')
    return { key, botId, conversationId }
  }
  ipcMain.handle('companion:open', (event, key: unknown) => {
    own(event)
    opened = target(key)
    activity.recent = opened
    refresh(); reposition(); visible(); win?.setFocusable(true); win?.focus()
  })
  ipcMain.handle('companion:back', event => { own(event); opened = undefined; reposition(); refresh() })
  ipcMain.handle('companion:dismiss', (event,key: unknown) => {
    own(event)
    const item = target(key)
    if (opened?.key === key) opened = undefined
    dismissed.add(item.key); activity.dismiss(item.botId, item.conversationId)
    refresh(); reposition()
  })
  ipcMain.handle('companion:full', (event,key: unknown) => {
    own(event); const item = target(key,true)
    opened = undefined; refresh(); reposition()
    opts.open(item.conversationId)
  })
  ipcMain.handle('companion:send', async (event,key: unknown,text: unknown,nonce: unknown) => {
    own(event); const item = target(key,true)
    await opts.chat.send(item.key,item.botId,item.conversationId,text,nonce)
    refresh()
  })
  ipcMain.handle('companion:respond', (event,key: unknown,id: unknown,text: unknown) => {
    own(event); const item = target(key,true)
    opts.chat.respond(item.key,item.botId,item.conversationId,id,text)
    refresh()
  })
  ipcMain.handle('companion:new-chat', event => { own(event); refresh(); if (current.snapshot.items.length) opts.open(null) })
  function displaysChanged() { drag=undefined; reposition(); visible() }
  screen.on('display-metrics-changed', displaysChanged)
  screen.on('display-removed', displaysChanged)
  screen.on('display-added', displaysChanged)

  return {
    reposition,
    onEvent<C extends keyof EventMap>(channel: C, payload: EventMap[C]) {
      if (!enabled || disposed) return
      if (channel === 'conv:entry') {
        const { entry } = payload as EventMap['conv:entry']
        if (entry.kind !== 'tool-call' && opened?.conversationId !== entry.conversationId) return
        activity.tool(entry)
      } else if (channel === 'turn:replied') {
        const ids = payload as EventMap['turn:replied']
        const reply = opts.reply(ids)
        if (reply) activity.reply(ids.botId, ids.conversationId, reply.text, reply.unread, Date.now())
      } else if (channel === 'conv:changed') {
        const id = (payload as EventMap['conv:changed']).conversation.id
        if (opened?.conversationId !== id && activity.recent?.conversationId !== id &&
            ![...current.targets.values()].includes(id)) return
        // A reset clears every entry before this event. Discard both the open transcript and its passive preview.
        if (!opts.chat.hasEntries(id)) {
          if (opened?.conversationId === id) opened = undefined
          activity.forget(id)
        }
        // A changed membership also invalidates targets and historical senders during refresh.
      } else if (channel === 'conv:deleted') {
        const { conversationId } = payload as EventMap['conv:deleted']
        activity.forget(conversationId)
        for (const key of dismissed) if (JSON.parse(key)[1] === conversationId) dismissed.delete(key)
      } else if (channel === 'bot:state') {
        const state = (payload as EventMap['bot:state']).state
        if (state.phase === 'reading') dismissed.delete(JSON.stringify([state.botId,state.conversationId]))
        activity.state(state)
      } else if (channel === 'bots:changed') {
        // A bot's notification or the user's preview preference may have changed.
        activity.finished.clear()
      } else return
      refresh()
    },
    configure(settings: AppSettings) {
      enabled = settings.background.activityCompanion !== false
      theme = settings.theme
      const previews = settings.notifications.enabled && settings.background.activityPreviews !== false
      if (allowPreviews && !previews) activity.finished.clear()
      allowPreviews = previews
      if (enabled) { refresh(); return }
      clearTimeout(timer); timer = undefined; clearTimeout(expiryTimer)
      activity.clear()
      dismissed.clear()
      current = companionSnapshot([], opts.name, Date.now())
      destroyWindow()
    },
    destroyWindow,
    dispose() {
      disposed = true; clearTimeout(timer); clearTimeout(expiryTimer); destroyWindow()
      for (const name of ['state','move','open','back','dismiss','full','send','respond','new-chat']) ipcMain.removeHandler('companion:'+name)
      screen.removeListener('display-metrics-changed', displaysChanged)
      screen.removeListener('display-removed', displaysChanged)
      screen.removeListener('display-added', displaysChanged)
    }
  }
}
