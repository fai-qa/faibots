import { desktopCapturer, dialog, type BrowserWindow } from 'electron'

/** Computer audio is granted only to this window after a fresh native confirmation. */
export function installMeetingCapture(window: BrowserWindow) {
  window.webContents.session.setDisplayMediaRequestHandler(async (request, callback) => {
    if (window.isDestroyed() || !request.frame || request.frame !== window.webContents.mainFrame || !request.audioRequested) {
      callback(null); return
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      if (!sources.length) { callback(null); return }
      const choice = await dialog.showMessageBox(window, { type: 'question', title: 'Record computer audio',
        message: 'Record audio playing on this computer?', detail: 'This includes other apps. Only audio is saved; video frames are discarded. Stop recording in Meetings when finished.',
        buttons: ['Cancel', ...sources.map(source => source.name)], defaultId: 0, cancelId: 0, noLink: true })
      const source = sources[choice.response - 1]
      if (!source || window.isDestroyed() || request.frame !== window.webContents.mainFrame) { callback(null); return }
      callback({ video: source, audio: 'loopback' })
    } catch { callback(null) }
  })
}
