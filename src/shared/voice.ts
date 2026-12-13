/** Mono signed PCM. No filenames, endpoints or command strings cross this bridge. */
export const VOICE_RATE = 16_000
export const VOICE_SECONDS = 30
export const VOICE_TEXT_LIMIT = 2000

export type WhisperModel = 'fast' | 'accurate'
export const MODEL_BYTES: Record<WhisperModel, number> = { fast: 147951465, accurate: 487601967 }
export type SpeechLanguage = 'auto' | 'en' | 'ar'
export interface TranscriptionOptions {
  engine: 'local' | 'openai'
  model: WhisperModel
  language: SpeechLanguage
}

export interface VoiceSetup {
  models: Record<WhisperModel, boolean>
  openAIKey: boolean
  secureStorage: boolean
}

export interface ModelProgress {
  model: WhisperModel
  downloaded: number
  total: number
}

export interface DownloadResult {
  error?: 'network' | 'disk' | 'integrity' | 'cancelled'
}

export interface Transcript {
  text: string
  confidence: number
  error?: 'model' | 'key' | 'quota' | 'network' | 'service' | 'runtime' | 'timeout'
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
  setup(): Promise<VoiceSetup>
  download(model: WhisperModel): Promise<DownloadResult>
  onProgress(listener: (progress: ModelProgress) => void): () => void
  cancelDownload(): Promise<void>
  setOpenAIKey(key: string): Promise<void>
  microphoneMuted(): Promise<boolean>
  transcribe(samples: ArrayBuffer, options: TranscriptionOptions): Promise<Transcript>
  send(message: VoiceMessage): Promise<VoiceReply>
  cancel(): Promise<void>
}
