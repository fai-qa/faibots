import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { WindowMenuBridge } from '../shared/window-menu'
import type { VoiceBridge } from '../shared/voice'
import type { SpellingBridge } from '../shared/spelling'
import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  type EventChannel,
  type InvokeChannel,
  type FaiBotsBridge
} from '@shared/ipc'

const invokeAllowed = new Set<string>(INVOKE_CHANNELS)
const eventAllowed = new Set<string>(EVENT_CHANNELS)

const bridge: FaiBotsBridge = {
  invoke(channel: InvokeChannel, req: unknown) {
    if (!invokeAllowed.has(channel)) return Promise.reject(new Error(`Blocked IPC channel: ${channel}`))
    return ipcRenderer.invoke(channel, req)
  },
  on(channel: EventChannel, listener: (payload: unknown) => void) {
    if (!eventAllowed.has(channel)) throw new Error(`Blocked IPC event: ${channel}`)
    const wrapped = (_e: IpcRendererEvent, payload: unknown) => listener(payload)
    ipcRenderer.on(channel, wrapped)
    return () => ipcRenderer.removeListener(channel, wrapped)
  }
} as FaiBotsBridge

// Generated-page frames never receive the privileged bridge, even if frame preferences change.
if (process.isMainFrame) contextBridge.exposeInMainWorld('faibots', bridge)
if (process.isMainFrame && process.platform==='win32') {
  const spelling: SpellingBridge = {
    check: words => ipcRenderer.invoke('spelling:check', words),
    menu: request => ipcRenderer.invoke('spelling:menu', request)
  }
  contextBridge.exposeInMainWorld('faiSpelling', spelling)
  const voice: VoiceBridge = {
    setup: () => ipcRenderer.invoke('voice:setup'),
    download: model => ipcRenderer.invoke('voice:download', model),
    cancelDownload: () => ipcRenderer.invoke('voice:cancelDownload'),
    onProgress(listener) {
      const receive = (_event: IpcRendererEvent, progress: import('../shared/voice').ModelProgress) => listener(progress)
      ipcRenderer.on('voice:progress', receive)
      return () => ipcRenderer.removeListener('voice:progress', receive)
    },
    setOpenAIKey: key => ipcRenderer.invoke('voice:setOpenAIKey', key),
    microphoneMuted: () => ipcRenderer.invoke('voice:microphoneMuted'),
    transcribe: (samples, options) => ipcRenderer.invoke('voice:transcribe', samples, options),
    send: message => ipcRenderer.invoke('voice:send', message),
    cancel: () => ipcRenderer.invoke('voice:cancel')
  }
  contextBridge.exposeInMainWorld('faiVoice', voice)
  const menu:WindowMenuBridge = {
    open: (menu,x,y)=>ipcRenderer.invoke('titlebar:menu',menu,x,y),
    onCommand: listener=>{
      const receive=(_event:IpcRendererEvent, command:Parameters<typeof listener>[0])=>listener(command)
      ipcRenderer.on('titlebar:command',receive)
      return ()=>{ipcRenderer.removeListener('titlebar:command',receive)}
    }
  }
  contextBridge.exposeInMainWorld('faiWindowMenu',menu)
}
