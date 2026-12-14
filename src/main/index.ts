import { app, BrowserWindow, dialog, shell } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AppSettings } from '@shared/domain'
import { companionFields, companionMode } from '@shared/background-settings'
import type { CompanionControls } from './platform/companion-menu'
import type { EventBus, Services } from './contracts'
import { buildHandlers, registerHandlers } from './ipc/handlers'
import { createSafeStorageCipher, encryptionAvailable, isChatWindowFocused, notify } from './platform/electron'
import { createNotifier } from './platform/notifier'
import { createActivityCompanion } from './companion/window'
import { companionChat } from './companion/chat'
import { appIconPath, createTrayController, HIDDEN_ARG, setOpenAtLogin, type TrayController } from './platform/tray'
import { installWindowsTitleBar, titleBarColors } from './platform/title-bar'
import { resolveDefaultUserData } from './platform/user-data'
import { createPlatformServices } from './platform-services'
import { deliverWorkReplies } from './agent/work-brief-tools'
import { createRuntimeServices } from './runtime-services'
import { createKnowledgeService } from './knowledge/service'
import { knowledgeProposalTool } from './knowledge/tool'
import { createContextCapture } from './platform/context-capture'
import { createSkillReviewService } from './skills/review'
import { installMeetingCapture } from './platform/meeting-capture'
import { installVoice } from './voice/window'
import { installSpelling } from './spelling/window'
import { createPluginService } from './plugins/service'
import { createMeetingService } from './meetings/service'
import { createMarketplaceHandoff } from './marketplace/service'
import { stopWorkflows } from './workflows/service'
import { installMarketplaceProtocol } from './marketplace/protocol'
import { registerHtmlPreviewScheme, installHtmlPreviewProtocol, installHtmlPreviewWindow } from './platform/html-preview'

let mainWindow: BrowserWindow | null = null
let voice: ReturnType<typeof installVoice> | undefined
let services: Services | undefined
let onBusEvent: EventBus['emit'] | undefined
let tray: TrayController | undefined
let companion: ReturnType<typeof createActivityCompanion> | undefined
/** Set once the user really quits (tray menu, app menu), so closing the window stops hiding it. */
let quitting = false
let toldAboutTray = false
/** Launched at sign-in: stay in the tray until the user opens the window. */
const startHidden = process.argv.includes(HIDDEN_ARG)

/** Main -> renderer events. Every service emits through this one bus. */
const bus: EventBus = {
  emit(channel, payload) {
    const win = mainWindow
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
    onBusEvent?.(channel, payload)
  }
}

function companionControls(settings: Services['store']['settings']): CompanionControls {
  return {
    getMode: () => companionMode(settings.get().background),
    setMode(mode) {
      if (quitting) return
      const { background } = settings.get()
      if (companionMode(background) === mode) return
      const updated = settings.update({ background: { ...background, ...companionFields(mode) } })
      bus.emit('settings:changed', { settings: updated })
    }
  }
}

let marketplaceFocusRequested = false
const marketplace = createMarketplaceHandoff({
  recipes: () => {
    if (!services) throw new Error('faibots is still starting.')
    return services.recipes
  },
  notify: () => bus.emit('marketplace:changed', { at: Date.now() }),
  imported: () => { if (services) bus.emit('bots:changed', { bots: services.store.bots.list() }) },
  focus: () => {
    marketplaceFocusRequested = true
    if (app.isReady() && services) focusWindow()
  }
})

function createWindow(): BrowserWindow {
  marketplace.rendererUnavailable()
  const windowTheme = () => services?.store.settings.get().theme ?? 'system'
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'faibots',
    icon: appIconPath(),
    ...(process.platform === 'win32' && {titleBarStyle:'hidden',titleBarOverlay:titleBarColors(windowTheme())}),
    backgroundColor: '#0f1012',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      // Local English and Arabic dictionaries replace Chromium's download on Windows.
      spellcheck: process.platform !== 'win32',
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false
    }
  })

  installMeetingCapture(win)
  if (process.platform === 'win32') installSpelling(win)
  if (process.platform === 'win32' && services) {
    voice = installVoice(win, services)
    installWindowsTitleBar(win, windowTheme, quitApp, companionControls(services.store.settings))
  }
  installHtmlPreviewWindow(win)
  win.webContents.on('did-start-loading', () => marketplace.rendererUnavailable())
  win.once('ready-to-show', () => {
    if (!(startHidden && keepRunning()) || shownOnce || marketplaceFocusRequested) win.show()
    if (marketplaceFocusRequested) { win.focus(); marketplaceFocusRequested = false }
    shownOnce = true
  })

  // With "keep running" on, closing the window hides FaiBots to the tray so routines go on.
  win.on('close', (event) => {
    if (quitting || !keepRunning()) return
    event.preventDefault()
    win.hide()
    if (!toldAboutTray) {
      toldAboutTray = true
      notify({
        title: 'faibots is still running',
        body: 'Your routines keep going. Open faibots or quit it from the tray icon.',
        urgent: false,
        onClick: () => focusWindow()
      })
    }
  })

  // Open external links in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url).catch((err) => console.error('[main] could not open link:', err))
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault()
  })

  // The dev server URL is for `npm run dev` only. The installed app ignores it, so no other program
  // can point this window (and its preload bridge) at another page.
  const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  win.webContents.once('did-finish-load', () => win.webContents.send('app:ready', { at: Date.now() }))
  win.on('move', () => companion?.reposition())
  win.on('closed', () => {
    if (mainWindow === win) { mainWindow = null; marketplace.rendererUnavailable(); companion?.destroyWindow() }
  })
  return win
}

let shownOnce = false

function keepRunning(): boolean {
  try {
    return services?.store.settings.get().background.keepRunning ?? false
  } catch {
    return false
  }
}

// Portable and command-line profiles have their own workspace and Windows sign-in entry.
function explicitProfile(): string | undefined {
  const custom = process.argv.some((arg) => arg === '--user-data-dir' || arg.startsWith('--user-data-dir='))
  return custom ? app.getPath('userData') : undefined
}

/** Tray, sign-in item, routine timer and webhook server follow the settings. */
function applyBackgroundSettings(s: Services, settings: AppSettings): void {
  if (quitting) return
  if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) mainWindow.setTitleBarOverlay(titleBarColors(settings.theme))
  companion?.configure(settings)
  tray?.setVisible(settings.background.keepRunning)
  tray?.refresh()
  try {
    setOpenAtLogin(settings.background.keepRunning && settings.background.openAtLogin, explicitProfile())
  } catch (err) {
    console.error('[main] could not change the sign-in item:', err instanceof Error ? err.message : err)
  }
  s.routines.refresh()
  if (settings.webhooks.enabled) {
    // A failed bind stays off until the owner changes the port or explicitly switches it back on.
    if (s.webhooks.status().port === settings.webhooks.port) return
    void s.webhooks.listen(settings.webhooks.port).then((status) => {
      if (status.error) console.error('[main] webhook server:', status.error)
    })
  } else {
    void s.webhooks.close()
  }
}

function quitApp(): void {
  quitting = true
  app.quit()
}

function focusWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow()
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  return mainWindow
}

function startServices(): Services {
  const dataDir = app.getPath('userData')
  // Startup safeStorage gate: with OS encryption unavailable the vault must refuse NEW secrets
  // (never silently store plaintext); reads of existing entries keep working. Checked live at
  // every save too, since availability can change at runtime.
  if (!encryptionAvailable()) {
    console.warn('[main] OS encryption (safeStorage) is not available: new secrets cannot be stored. Existing secrets remain readable.')
  }
  const platform = createPlatformServices({
    dataDir,
    bus,
    cipher: createSafeStorageCipher(),
    homeDir: homedir(),
    defaultWorkspaceRoot: explicitProfile() ? join(dataDir, 'workspaces') : undefined,
    canStoreSecrets: encryptionAvailable,
    openExternal: (url) => shell.openExternal(url)
  })
  const base = { ...platform, bus, dataDir }
  const runtime = createRuntimeServices(base)
  const all: Services = { ...base, ...runtime, marketplace }
  all.meetings = createMeetingService({ ...all, store: platform.store })
  all.meetings.recover()
  all.knowledge = createKnowledgeService({ store: platform.store, memory: all.memory, skills: all.skills })
  all.tools.register(knowledgeProposalTool(all.knowledge))
  all.contextCapture = createContextCapture(dataDir)
  all.skillReview = createSkillReviewService({ skills: all.skills })
  all.plugins = createPluginService({ dataDir, db: platform.store.db, store: platform.store, skills: all.skills, mcp: all.mcp, bus })

  const notifier = createNotifier({
    store: all.store,
    redact: text => all.secrets.redact(text),
    isWindowFocused: () => isChatWindowFocused(mainWindow),
    show: ({ title, body, urgent, conversationId }) =>
      notify({
        title,
        body,
        urgent,
        sound: all.store.settings.get().notifications.sound,
        onClick: () => focusWindow().webContents.send('nav:focus-conversation', { conversationId })
      })
  })
  const controls = companionControls(all.store.settings)
  if (process.platform === 'win32') companion = createActivityCompanion({
    controls,
    showWorkspace: () => void focusWindow(),
    chat: companionChat(all),
    main: () => mainWindow, live: () => all.runtime.liveStates(), name: id => all.store.bots.get(id)?.name,
    reply: notifier.reply,
    devUrl: app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'],
    open: id => {
      if (id && !all.store.conversations.get(id)) return
      const win = focusWindow()
      if (id) win.webContents.send('nav:focus-conversation', { conversationId: id })
      else win.webContents.send('nav:new-chat', {})
    }
  })
  onBusEvent = (channel, payload) => {
    voice?.onEvent(channel, payload)
    notifier.onEvent(channel, payload)
    companion?.onEvent(channel, payload)
    if (channel === 'settings:changed') applyBackgroundSettings(all, (payload as { settings: AppSettings }).settings)
  }
  all.approvals.subscribe((event) => notifier.onApproval(event))

  tray = createTrayController({
    companion: controls,
    open: () => void focusWindow(),
    quit: quitApp,
    routinesPaused: () => all.store.settings.get().background.routinesPaused,
    setRoutinesPaused: (routinesPaused) => {
      const current = all.store.settings.get()
      const settings = all.store.settings.update({ background: { ...current.background, routinesPaused } })
      bus.emit('settings:changed', { settings })
    }
  })
  applyBackgroundSettings(all, all.store.settings.get())
  all.routines.start()
  void deliverWorkReplies(platform.store, all.runtime).catch((err) => console.warn('[work] Could not deliver pending owner reply', err instanceof Error ? err.message : 'unknown'))
  return all
}

let shuttingDown = false

/** Stop background work before quitting. The renderer can still read until its window closes. */
async function shutdown(): Promise<void> {
  const s = services
  if (!s) return
  services = undefined
  voice?.cancel()
  voice = undefined
  companion?.dispose(); companion = undefined
  app.once('will-quit', () => {
    try {
      s.store.close()
    } catch (err) {
      console.error('[main] closing the database failed:', err instanceof Error ? err.message : err)
    }
  })
  tray?.destroy()
  tray = undefined
  // Cancel producers and the turns they can be queued behind before waiting for either side.
  // Turns can still use the transports while draining.
  const steps = (async () => {
    s.meetings?.shutdown()
    await Promise.allSettled([
      stopWorkflows(s.store),
      s.routines.shutdown(),
      s.webhooks.close(),
      s.runtime.shutdown().catch((err) => console.error('[main] runtime shutdown failed:', err))
    ])
    await Promise.allSettled([s.mcp.shutdown(), s.bridge.shutdown()])
  })()
  await Promise.race([steps, new Promise((r) => setTimeout(r, 5000))])
}

function reportStartupFailure(error: unknown): void {
  let message = error instanceof Error ? error.message : String(error)
  if (/ENOSPC|database or disk is full/i.test(message)) {
    message = 'Free up space on the drive that holds your data, then reopen faibots. Keep the data folder and its backups intact.'
  } else if (/EBUSY|EACCES|EPERM|database is locked/i.test(message)) {
    message = 'Close other apps using the data folder and check that you can write to it, then reopen faibots. Keep the backups intact.'
  }
  console.error('[main] startup failed:', error)
  dialog.showErrorBox('faibots could not start', `${message}\n\nData folder: ${app.getPath('userData')}`)
  app.exit(1)
}

// Choose the established profile before Electron locks the folder or opens any services.
function selectDefaultProfile(): Error | undefined {
  if (explicitProfile()) return
  const current = app.getPath('userData')
  try {
    const established = resolveDefaultUserData(app.getPath('appData'), current)
    if (established !== current) app.setPath('userData', established)
  } catch (cause) {
    return new Error('Could not check the existing FaiBots data folder. Check access to the folder and try again.', { cause })
  }
}

const profileError = selectDefaultProfile()
// One running copy only: two would write the same database and secrets file.
if (profileError) {
  void app.whenReady().then(() => reportStartupFailure(profileError))
} else if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  registerHtmlPreviewScheme()
  installMarketplaceProtocol(app, marketplace, {
    argv: process.argv, smoke: !!process.env['FAIBOTS_SMOKE_ELECTRON'], customProfile: !!explicitProfile(),
    focus: () => {
      if (app.isReady() && services) focusWindow()
      else marketplaceFocusRequested = true
    }
  })

  // Windows ties toasts to this id; it must match the installer's appId.
  if (process.platform === 'win32') app.setAppUserModelId('com.faibots.app')

  process.on('unhandledRejection', (reason) => {
    console.error('[main] unhandled rejection:', reason instanceof Error ? reason.stack ?? reason.message : reason)
  })

  app.whenReady().then(() => {
    try {
      installHtmlPreviewProtocol()
      services = startServices()
      const getWindow = () => mainWindow
      registerHandlers(buildHandlers(services, getWindow), getWindow)
    } catch (err) {
      // Without services the window would be an empty shell; say why and quit instead.
      reportStartupFailure(err)
      return
    }
    mainWindow = createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
    })
  })

  app.on('before-quit', (event) => {
    quitting = true
    if (shuttingDown) {
      event.preventDefault()
      return
    }
    if (!services) return
    event.preventDefault()
    shuttingDown = true
    void shutdown().finally(() => {
      shuttingDown = false
      app.quit()
    })
  })

  app.on('window-all-closed', () => {
    // With "keep running" the window only hides, so this fires on a real quit only.
    if (process.platform !== 'darwin' && !keepRunning()) app.quit()
  })
}
