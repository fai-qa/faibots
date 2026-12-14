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

export interface MeetingInvoke {
  'meetings:list': { req: { botId: string }; res: Meeting[] }
  'meetings:start': { req: { botId: string; title: string; input: MeetingInput; mimeType: string; consent: boolean }; res: Meeting }
  'meetings:append': { req: { id: string; sequence: number; bytes: Uint8Array }; res: Meeting }
  'meetings:stop': { req: { id: string; interrupted?: boolean }; res: Meeting }
  'meetings:transcribe': { req: { id: string; providerId: string; model: string; consent: boolean }; res: Meeting }
  'meetings:transcript': { req: { id: string; text: string }; res: Meeting }
  'meetings:summarize': { req: { id: string; model?: { providerId: string; modelId: string } }; res: Meeting }
  'meetings:review': { req: { id: string; summary: string; revision: number }; res: Meeting }
  'meetings:cancel': { req: { id: string }; res: Meeting }
  'meetings:delete-audio': { req: { id: string }; res: Meeting }
  'meetings:delete': { req: { id: string }; res: void }
  'meetings:save-project': { req: MeetingReview & { id: string; projectId: string }; res: { pageId: string } }
}
export const MEETING_CHANNELS = ['meetings:list', 'meetings:start', 'meetings:append', 'meetings:stop',
  'meetings:transcribe', 'meetings:transcript', 'meetings:summarize', 'meetings:review', 'meetings:cancel',
  'meetings:delete-audio', 'meetings:delete', 'meetings:save-project'] as const
export const MAX_RECORDING_BYTES = 25 * 1024 * 1024
export const MAX_AUDIO_CHUNK = 1024 * 1024
