import { Menu, nativeTheme, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import type { AppSettings } from '@shared/domain'
import { windowMenus, type WindowCommand, type WindowMenu } from '@shared/window-menu'
import { companionMenu, syncCompanionMenu, type CompanionControls } from './companion-menu'

export function titleBarColors(theme: AppSettings['theme']) {
  const dark = theme === 'dark' || (theme === 'system' && nativeTheme.shouldUseDarkColors)
  return {
    color: dark ? '#000000' : '#f4f5f6',
    symbolColor: dark ? '#ffffff' : '#1b1c1f',
    height: 36
  }
}

export function installWindowsTitleBar(
  win: BrowserWindow,
  theme: () => AppSettings['theme'],
  quit: () => void,
  controls: CompanionControls
) {
  const send = (command: WindowCommand) => win.webContents.send('titlebar:command', command)
  const separator: MenuItemConstructorOptions = { type: 'separator' }
  const contents: Record<WindowMenu, MenuItemConstructorOptions[]> = {
    File: [
      {
        label: 'New chat',
        accelerator: 'Ctrl+Shift+N',
        registerAccelerator: false,
        click: () => send('new-chat')
      },
      {
        label: 'Settings…',
        accelerator: 'Ctrl+,',
        registerAccelerator: false,
        click: () => send('settings')
      },
      separator,
      { role: 'close' },
      { label: 'Quit faibots', accelerator: 'Ctrl+Q', click: quit }
    ],
    Edit: [
      { role: 'undo' },
      { role: 'redo' },
      separator,
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'delete' },
      separator,
      { role: 'selectAll' }
    ],
    View: [
      {
        label: 'Command menu…',
        accelerator: 'Ctrl+K',
        registerAccelerator: false,
        click: () => send('commands')
      },
      companionMenu(controls),
      separator,
      { role: 'reload' },
      { role: 'forceReload' },
      { role: 'toggleDevTools' },
      separator,
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      separator,
      { role: 'togglefullscreen' }
    ],
    Window: [
      { role: 'minimize' },
      {
        id: 'maximize',
        label: 'Maximize',
        click: () => {
          if (win.isMaximized()) win.unmaximize()
          else win.maximize()
        }
      },
      separator,
      { role: 'close' }
    ]
  }

  const menu = Menu.buildFromTemplate(
    windowMenus.map(label => ({ id: label, label, submenu: contents[label] }))
  )
  win.setMenu(menu)
  win.setAutoHideMenuBar(false)
  win.setMenuBarVisibility(false)

  const updateColors = () => {
    if (!win.isDestroyed()) win.setTitleBarOverlay(titleBarColors(theme()))
  }
  nativeTheme.on('updated', updateColors)
  win.once('closed', () => nativeTheme.removeListener('updated', updateColors))

  win.webContents.ipc.handle('titlebar:menu', (event, group: WindowMenu, x: number, y: number) => {
    if (
      event.senderFrame !== win.webContents.mainFrame ||
      !windowMenus.includes(group) ||
      !Number.isFinite(x) ||
      !Number.isFinite(y)
    ) {
      throw Error('Menu unavailable.')
    }

    const submenu = menu.getMenuItemById(group)?.submenu
    if (!submenu) return
    if (group === 'View') syncCompanionMenu(submenu, controls.getMode())

    const maximize = menu.getMenuItemById('maximize')
    if (maximize) maximize.label = win.isMaximized() ? 'Restore' : 'Maximize'

    const zoom = win.webContents.getZoomFactor()
    const bounds = win.getContentBounds()
    return new Promise<void>(resolve => submenu.popup({
      window: win,
      x: Math.min(bounds.width - 1, Math.max(0, Math.round(x * zoom))),
      y: Math.min(bounds.height - 1, Math.max(0, Math.round(y * zoom))),
      callback: resolve
    }))
  })
}
