// The tray icon that keeps faibots (and its routines) running when the window is closed, plus
// "start at sign-in". Routines only run while the app is running.

import { app, Menu, nativeImage, Tray } from 'electron'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { PAUSE_LABEL } from '@shared/background-settings'
import { companionMenu, type CompanionControls } from './companion-menu'

export function appIconPath(): string {
  return app.isPackaged ? join(process.resourcesPath, 'fai-icon.png') : join(app.getAppPath(), 'build', 'icon.png')
}

/** Launch argument used for start-at-sign-in: open straight to the tray, without a window. */
export const HIDDEN_ARG = '--hidden'

export interface TrayController {
  /** Show or remove the icon. */
  setVisible(visible: boolean): void
  /** Refresh checkmarks after settings change. */
  refresh(): void
  destroy(): void
}

export function createTrayController(deps: {
  open(): void
  quit(): void
  routinesPaused(): boolean
  setRoutinesPaused(paused: boolean): void
  companion?: CompanionControls
}): TrayController {
  let tray: Tray | undefined

  const menu = () =>
    Menu.buildFromTemplate([
      { label: 'Open faibots', click: () => deps.open() },
      ...(process.platform === 'win32' && deps.companion ? [companionMenu(deps.companion)] : []),
      { type: 'separator' },
      {
        label: PAUSE_LABEL,
        type: 'checkbox',
        checked: deps.routinesPaused(),
        click: (item) => deps.setRoutinesPaused(item.checked)
      },
      { type: 'separator' },
      { label: 'Quit faibots', click: () => deps.quit() }
    ])

  return {
    setVisible(visible) {
      if (!visible) {
        tray?.destroy()
        tray = undefined
        return
      }
      if (tray) return
      const image = nativeImage.createFromPath(appIconPath())
      tray = new Tray(image.resize({ width: process.platform === 'darwin' ? 18 : 32 }))
      tray.setToolTip('faibots: your bots keep running here')
      tray.setContextMenu(menu())
      tray.on('click', () => deps.open())
    },
    refresh() {
      tray?.setContextMenu(menu())
    },
    destroy() {
      tray?.destroy()
      tray = undefined
    }
  }
}

/** Start with Windows / macOS sign-in, opening to the tray. Not available in a dev build. */
export function setOpenAtLogin(open: boolean, profile?: string): void {
  if (!app.isPackaged) return
  if (profile && process.platform === 'win32') {
    const id = createHash('sha256').update(profile.toLowerCase()).digest('hex').slice(0, 24)
    app.setLoginItemSettings({
      openAtLogin: open,
      name: `faibots-profile-${id}`,
      args: [`--user-data-dir=${profile}`, HIDDEN_ARG]
    })
    return
  }
  app.setLoginItemSettings({ openAtLogin: open, args: [HIDDEN_ARG] })
}
