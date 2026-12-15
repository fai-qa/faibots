import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { CompanionBridge, CompanionSnapshot } from '../shared/activity-companion'

const api: CompanionBridge = {
  move: action => ipcRenderer.invoke('companion:move', action),
  state: () => ipcRenderer.invoke('companion:state'),
  subscribe(listener) {
    const receive = (_event: IpcRendererEvent, value: CompanionSnapshot) => listener(value)
    ipcRenderer.on('companion:changed', receive)
    return () => ipcRenderer.removeListener('companion:changed', receive)
  },
  open: (key: string) => ipcRenderer.invoke('companion:open', key),
  back: () => ipcRenderer.invoke('companion:back'),
  dismiss: key => ipcRenderer.invoke('companion:dismiss', key),
  full: key => ipcRenderer.invoke('companion:full', key),
  send: (key, text, nonce) => ipcRenderer.invoke('companion:send', key, text, nonce),
  respond: (key, questionId, text) => ipcRenderer.invoke('companion:respond', key, questionId, text),
  newChat: () => ipcRenderer.invoke('companion:new-chat'),
  openPrimary: () => ipcRenderer.invoke('companion:open-primary'),
  hide: () => ipcRenderer.invoke('companion:hide')
}
if (process.isMainFrame) contextBridge.exposeInMainWorld('faiCompanion', api)
