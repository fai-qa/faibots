/** Windows speech uses mono signed PCM. No filenames or command strings cross this bridge. */
export const VOICE_RATE = 16_000
export const VOICE_SECONDS = 30
export const VOICE_TEXT_LIMIT = 2000

export interface VoiceLanguage {
  locale: string
  label: string
  canSpeak: boolean
}

export interface Transcript {
  text: string
  confidence: number
}

export interface VoiceMessage {
  conversationId: string
  text: string
  locale: string
  readAloud: boolean
}

export type VoiceReply =
  | { kind: 'sent' | 'cancelled' | 'private' | 'unavailable' | 'timeout' }
  | { kind: 'audio'; samples: ArrayBuffer }

export interface VoiceBridge {
  languages(): Promise<VoiceLanguage[]>
  microphoneMuted(): Promise<boolean>
  transcribe(samples: ArrayBuffer, locale: string): Promise<Transcript>
  send(message: VoiceMessage): Promise<VoiceReply>
  cancel(): Promise<void>
}
