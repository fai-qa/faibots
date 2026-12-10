import type { AppSettings, BotPhase } from './domain'

export const ACTIVITY_FRESH_MS = 60_000

export interface CompanionItem {
  key: string
  name: string
  phase: Exclude<BotPhase, 'idle'> | 'finished' | 'recent'
  detail?: string
  preview?: string
  unread?: number
}
export interface CompanionSnapshot {
  items: CompanionItem[]
  theme?: AppSettings['theme']
  chat?: CompanionChat
}
export interface CompanionMessage {
  id: string
  who: 'self' | 'bot'
  name: string
  text: string
  question?: { id: string; options: string[]; status: 'pending' | 'answered' | 'dismissed' | 'interrupted' }
}
export interface CompanionChat {
  key: string
  title: string
  messages: CompanionMessage[]
  fullReview: boolean
}
export interface CompanionBridge {
  state(): Promise<CompanionSnapshot>
  subscribe(listener: (state: CompanionSnapshot) => void): () => void
  open(key: string): Promise<void>
  back(): Promise<void>
  dismiss(key: string): Promise<void>
  full(key: string): Promise<void>
  send(key: string, text: string, nonce: string): Promise<void>
  respond(key: string, questionId: string, text: string | null): Promise<void>
  newChat(): Promise<void>
}
