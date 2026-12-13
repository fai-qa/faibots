import type { FaiBotsBridge } from '../shared/ipc'
import type { WindowMenuBridge } from '../shared/window-menu'

declare global {
  interface Window {
    faibots: FaiBotsBridge
    faiWindowMenu?: WindowMenuBridge
  }
}

export {}
