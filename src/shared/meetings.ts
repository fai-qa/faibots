import type { ProviderConfig } from './domain'
import { baseUrlOf } from './provider-catalog'

export function transcriptionEndpoint(provider: ProviderConfig) {
  const base = new URL(baseUrlOf(provider) ?? '')
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
  if (base.username || base.password || base.search || base.hash || (base.protocol !== 'https:' && !(base.protocol === 'http:' && local)))
    throw new Error('Transcription requires HTTPS, or HTTP on localhost.')
  return base.toString().replace(/\/$/, '') + '/audio/transcriptions'
}

export type MeetingState = 'recording' | 'recorded' | 'transcribing' | 'summarizing' | 'ready' | 'interrupted' | 'error'
export type MeetingInput = 'microphone' | 'computer' | 'both'
export interface TranscriptRevision { revision: number; text: string; source: 'manual' | 'provider'; createdAt: number }
export interface Meeting {
  id: string; botId: string; title: string; input: MeetingInput; state: MeetingState
  mimeType: string; createdAt: number; updatedAt: number; bytes: number; chunks: number
  transcripts: TranscriptRevision[]; summary: string; reviewedRevision?: number; error?: string
}
export interface MeetingReview {
  projectName: string
  revision: number
  summary: string
}

/** Versions are the last observed updatedAt values. Every write advances them. */
interface MeetingEdit { id: string; version: number }
interface MeetingSend extends MeetingEdit { providerVersion: number }
export interface MeetingInvoke {
  'meetings:list': { req: { botId: string }; res: Meeting[] }
  'meetings:start': { req: { botId: string; title: string; input: MeetingInput; mimeType: string; consent: boolean }; res: Meeting }
  'meetings:append': { req: { id: string; sequence: number; bytes: Uint8Array }; res: Meeting }
  'meetings:stop': { req: { id: string; interrupted?: boolean }; res: Meeting }
  'meetings:transcribe': { req: MeetingSend & { providerId: string; model: string; consent: boolean }; res: Meeting }
  'meetings:transcript': { req: MeetingEdit & { text: string }; res: Meeting }
  'meetings:summarize': { req: MeetingSend & { model?: { providerId: string; modelId: string } }; res: Meeting }
  'meetings:review': { req: MeetingEdit & { summary: string; revision: number }; res: Meeting }
  'meetings:cancel': { req: { id: string }; res: Meeting }
  'meetings:delete-audio': { req: MeetingEdit; res: Meeting }
  'meetings:delete': { req: MeetingEdit; res: void }
  'meetings:save-project': { req: MeetingReview & { id: string; projectId: string }; res: { pageId: string } }
}
export const MEETING_CHANNELS = ['meetings:list', 'meetings:start', 'meetings:append', 'meetings:stop',
  'meetings:transcribe', 'meetings:transcript', 'meetings:summarize', 'meetings:review', 'meetings:cancel',
  'meetings:delete-audio', 'meetings:delete', 'meetings:save-project'] as const
export const MAX_RECORDING_BYTES = 25 * 1024 * 1024
export const MAX_AUDIO_CHUNK = 1024 * 1024
export const MAX_TRANSCRIPT_REVISIONS = 100
