import type { BrowserWindow } from 'electron'
import { z } from 'zod'
import type { DownloadResult, VoiceBridge } from '@shared/voice'
import type { Services } from '../contracts'
import { VoiceModelError, VoiceModels } from './models'
import { createVoiceSession } from './session'
import { transcribe } from './transcribe'
import { windowsSpeech } from './windows-speech'

type Requests = Omit<VoiceBridge, 'onProgress'>

// A model download is independent of a hold. It can continue if the user
// switches windows, but closing the dialog, navigating or quitting cancels it.
export function installVoice(win: BrowserWindow, services: Services, models = new VoiceModels(services.dataDir)) {
  const focused = () => !win.isDestroyed() && win.isVisible() && win.isFocused() && !win.isMinimized()
  const voice = createVoiceSession(services, focused)
  const { secrets } = services
  let transfer: AbortController | undefined
  let cleanup: Promise<void> | undefined
  let checking: AbortController | undefined
  const cancelDownload = () => { transfer?.abort(); checking?.abort() }
  const dispose = () => { cancelDownload(); voice.cancel() }

  const handlers: Requests = {
    async setup() {
      checking?.abort()
      const controller = checking = new AbortController()
      const installed = (model: 'fast' | 'accurate') => models.installed(model, controller.signal).catch(() => false)
      const [fast, accurate] = await Promise.all([installed('fast'), installed('accurate')])
      controller.signal.throwIfAborted()
      checking = undefined
      let openAIKey = false, secureStorage = false
      try {
        openAIKey = !!secrets.getVoiceKey?.()
        secureStorage = !!secrets.canStoreSecrets?.()
      } catch { /* A locked vault must not prevent local transcription. */ }
      return { models: { fast, accurate }, openAIKey, secureStorage }
    },
    async setOpenAIKey(value) {
      const key = z.string().trim().max(512).parse(value)
      if (!secrets.setVoiceKey || (key && (!secrets.canStoreSecrets?.() || !/^sk-[a-zA-Z0-9_-]{12,}$/.test(key)))) {
        throw new Error('Invalid or unavailable credential.')
      }
      voice.cancel()
      secrets.setVoiceKey(key || null)
    },
    async download(value): Promise<DownloadResult> {
      const model = z.enum(['fast', 'accurate']).parse(value)
      // Retry may arrive before the cancelled writer has closed its staging file.
      if (transfer && !transfer.signal.aborted) return { error: 'cancelled' }
      const previous = cleanup
      const controller = transfer = new AbortController()
      let release!: () => void
      cleanup = new Promise<void>(done => { release = done })
      try {
        if (previous) await previous
        if (controller.signal.aborted) return { error: 'cancelled' }
        await models.download(model, controller.signal, (downloaded, total) => {
          if (!controller.signal.aborted && !win.isDestroyed()) {
            win.webContents.send('voice:progress', { model, downloaded, total })
          }
        })
        return controller.signal.aborted ? { error: 'cancelled' } : {}
      } catch (error) {
        if (controller.signal.aborted) return { error: 'cancelled' }
        const code = error instanceof VoiceModelError ? error.code : 'network'
        return { error: code === 'integrity' || code === 'disk' ? code : 'network' }
      } finally {
        if (transfer === controller) { transfer = undefined; cleanup = undefined }
        release()
      }
    },
    cancelDownload: async () => cancelDownload(),
    microphoneMuted: () => windowsSpeech.microphoneMuted(voice.start()),
    transcribe: (samples, options) => transcribe(samples, options, voice.start(), models, () => secrets.getVoiceKey?.()),
    send: voice.send,
    cancel: async () => voice.cancel()
  }
  function register<K extends keyof Requests>(name: K) {
    const handle = handlers[name] as (...args: Parameters<Requests[K]>) => Promise<unknown>
    win.webContents.ipc.handle('voice:' + name, async (event, ...args: Parameters<Requests[K]>) => {
      if (event.senderFrame !== win.webContents.mainFrame ||
          (name !== 'cancel' && name !== 'cancelDownload' && !focused())) {
        throw new Error('Voice requires the active faibots window.')
      }
      // Keep child process errors, validation details and user content out of IPC logs.
      try { return await handle(...args) } catch { throw new Error('Voice request failed.') }
    })
  }
  for (const name of Object.keys(handlers) as (keyof Requests)[]) register(name)
  win.on('blur', voice.cancel)
  win.on('hide', voice.cancel)
  win.on('minimize', voice.cancel)
  win.on('closed', dispose)
  win.webContents.on('did-start-loading', dispose)
  win.webContents.on('render-process-gone', dispose)
  return { ...voice, cancel: dispose }
}
