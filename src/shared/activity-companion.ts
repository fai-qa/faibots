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
  /** A pinned launcher is never a chat target. */
  pinned?: boolean
  dock?: CompanionDockView
  theme?: AppSettings['theme']
  chat?: CompanionChat
}
export interface CompanionDockView { side: 'left' | 'right'; offset: number }
export type CompanionMove =
  | { type: 'start' | 'move' | 'finish'; x: number; y: number }
  | { type: 'cancel' | 'enter' | 'leave' | 'left' | 'right' | 'up' | 'down' | 'center' }
export interface CompanionMessage {
  id: string
  who: 'self' | 'bot'
  name: string
  text: string
  question?: { id: string; options: string[]; status: 'pending' | 'answered' | 'dismissed' | 'interrupted' }
}
export interface CompanionChat {
  draft?: true
  key: string
  title: string
  messages: CompanionMessage[]
  fullReview: boolean
}
export interface CompanionBridge {
  move(action: CompanionMove): Promise<void>
  state(): Promise<CompanionSnapshot>
  subscribe(listener: (state: CompanionSnapshot) => void): () => void
  open(key: string): Promise<void>
  back(): Promise<void>
  dismiss(key: string): Promise<void>
  full(key: string): Promise<void>
  send(key: string, text: string, nonce: string): Promise<void>
  respond(key: string, questionId: string, text: string | null): Promise<void>
  newChat(): Promise<boolean>
  openPrimary(): Promise<boolean>
  hide(): Promise<void>
}
