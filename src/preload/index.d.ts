import type { FaiBotsBridge } from '../shared/ipc'
import type { WindowMenuBridge } from '../shared/window-menu'
import type { VoiceBridge } from '../shared/voice'
import type { SpellingBridge } from '../shared/spelling'

declare global {
  interface Window {
    faibots: FaiBotsBridge
    faiWindowMenu?: WindowMenuBridge
    faiVoice?: VoiceBridge
    faiSpelling?: SpellingBridge
  }
}

export {}
