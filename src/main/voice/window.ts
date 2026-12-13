import type { BrowserWindow } from 'electron'
import type { VoiceBridge } from '@shared/voice'
import type { Services } from '../contracts'
import { createVoiceSession } from './session'
import { windowsSpeech } from './windows-speech'

export function installVoice(win: BrowserWindow, services: Services) {
  const focused = () => !win.isDestroyed() && win.isVisible() && win.isFocused() && !win.isMinimized()
  const voice = createVoiceSession(services, focused)
  const handlers: VoiceBridge = {
    languages: () => windowsSpeech.languages(voice.start()),
    microphoneMuted: () => windowsSpeech.microphoneMuted(voice.start()),
    transcribe: (samples, locale) => windowsSpeech.transcribe(samples, locale, voice.start()),
    send: voice.send,
    cancel: async () => voice.cancel()
  }
  function register<K extends keyof VoiceBridge>(name: K) {
    const handle = handlers[name] as (...args: Parameters<VoiceBridge[K]>) => Promise<unknown>
    win.webContents.ipc.handle('voice:' + name, async (event, ...args: Parameters<VoiceBridge[K]>) => {
      if (event.senderFrame !== win.webContents.mainFrame || (name !== 'cancel' && !focused())) {
        throw new Error('Voice requires the active faibots window.')
      }
      // Keep child process errors, validation details and user content out of IPC logs.
      try { return await handle(...args) } catch { throw new Error('Voice request failed.') }
    })
  }
  register('languages')
  register('microphoneMuted')
  register('transcribe')
  register('send')
  register('cancel')
  win.on('blur', voice.cancel)
  win.on('hide', voice.cancel)
  win.on('minimize', voice.cancel)
  win.on('closed', voice.cancel)
  win.webContents.on('did-start-loading', voice.cancel)
  win.webContents.on('render-process-gone', voice.cancel)
  return voice
}
