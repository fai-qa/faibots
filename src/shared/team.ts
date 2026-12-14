import type { Id, PermissionMode } from './domain'

export const MAX_SPECIALISTS = 5
export const MAX_BRIEF_LENGTH = 12_000

/** Selection carries identity. A display name, note or prompt cannot confer authority. */
export interface Recipient {
  botId: Id
  revision: string
}

export interface DirectoryItem extends Recipient {
  route: string
  billing: string
  issue?: string
  remaining: number | null
  skills: string[]
  readSkill?: PermissionMode
  tools: string[]
  ask: PermissionMode
  assign: PermissionMode
}

export interface SpecialistRequest extends Recipient {
  mode: 'ask' | 'assign'
  brief: string
  deliverable?: string
  /** Indexes in this particular message's attachment list. Empty unless explicitly selected. */
  files: number[]
}

export interface TeamRequest {
  coordinator: Recipient
  requests: SpecialistRequest[]
}

/** Explicit group mentions and literals share offsets in the untrimmed textarea value. */
export interface Addressing {
  /** A guided summary chooses one member explicitly. All source text stays literal. */
  responderId?: Id
  literal: number[]
  recipients: { start: number; botId: Id; handle: string }[]
}

export interface TeamReceipt {
  coordinatorId: Id
  requests: { botId: Id; handle: string; mode: SpecialistRequest['mode']; brief: string; deliverable?: string; files: number[] }[]
}

export function requestCallId(entryId: string, index: number): string {
  return `request-${entryId}-${index}`
}
