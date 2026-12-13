import { Menu, type BrowserWindow, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron'
import { wordLanguage, type Correction, type SpellingMenu } from '@shared/spelling'
import { createSpelling } from './engine'

function editing(): MenuItemConstructorOptions[] {
  return [
    { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
    { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' }
  ]
}

export function installSpelling(win: BrowserWindow) {
  const view = win.webContents
  const engine = createSpelling()
  const current = (event: IpcMainInvokeEvent) =>
    !win.isDestroyed() && !view.isDestroyed() && event.senderFrame === view.mainFrame
  let menu: Menu | undefined
  let revision = 0
  function dispose() {
    revision++
    menu?.closePopup(win)
    engine.dispose()
  }
  view.on('did-start-loading', dispose)
  view.on('render-process-gone', dispose)
  win.on('closed', engine.dispose)

  // Plain editing is also available on technical fields. Never offer to learn their contents.
  view.on('context-menu', (_event, params) => {
    if (params.frame !== view.mainFrame || !params.isEditable) return
    const flags = params.editFlags
    const allowed = { undo: flags.canUndo, redo: flags.canRedo, cut: flags.canCut, copy: flags.canCopy,
      paste: flags.canPaste, selectAll: flags.canSelectAll }
    Menu.buildFromTemplate(editing().map(item => item.role
      ? { ...item, enabled: allowed[item.role as keyof typeof allowed] } : item)).popup({ window: win })
  })
  view.ipc.handle('spelling:check', (event, words: string[]) =>
    current(event) ? engine.check(words).catch(() => null) : null)
  view.ipc.handle('spelling:menu', async (event, request: SpellingMenu): Promise<Correction> => {
    if (!current(event) || !win.isFocused() || !wordLanguage(request?.word) || typeof request.learned !== 'boolean') return null
    const { word, learned, x, y } = request
    if (![x, y].every(Number.isSafeInteger)) return null
    const token = ++revision
    menu?.closePopup(win)
    const result = learned ? undefined : await engine.suggest(word).catch(() => undefined)
    if (token !== revision || !current(event) || !win.isFocused()) return null
    return new Promise(resolve => {
      const items: MenuItemConstructorOptions[] = []
      if (learned) {
        items.push({ label: 'Forget spelling', click: () => resolve('forget') })
      } else if (!result) {
        items.push({ label: 'Spelling unavailable', enabled: false })
      } else if (!result.correct) {
        for (const text of result.suggestions) {
          items.push({ label: text, click: () => resolve({ replace: text }) })
        }
        if (!items.length) items.push({ label: 'No suggestions', enabled: false })
        items.push({ type: 'separator' }, { label: 'Learn Spelling', click: () => resolve('learn') })
      }
      if (items.length) items.push({ type: 'separator' })
      const popup = menu = Menu.buildFromTemplate([...items, ...editing()])
      const { width, height } = win.getContentBounds()
      const zoom = view.getZoomFactor()
      popup.popup({
        window: win,
        x: Math.min(width - 1, Math.max(0, Math.round(x * zoom))),
        y: Math.min(height - 1, Math.max(0, Math.round(y * zoom))),
        callback: () => {
          if (menu === popup) menu = undefined
          resolve(null)
        }
      })
    })
  })
}
