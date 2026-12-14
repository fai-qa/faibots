import { create } from 'zustand'
import type { Meeting } from '@shared/meetings'

/** Window memory only. Never persist private drafts or treat them as approved content. */
interface Draft {
  botId: string
  revision: number
  baseSummary: string
  transcript?: string
  summary?: string
}

export const useMeetingDrafts = create<{ byId: ReadonlyMap<string, Draft> }>(() => ({ byId: new Map() }))
const drafts = () => useMeetingDrafts.getState().byId
const base = (meeting: Meeting) => ({
  botId: meeting.botId, revision: meeting.transcripts.at(-1)?.revision ?? 0, baseSummary: meeting.summary
})
export function needsComparison(meeting: Meeting, draft: Draft) {
  return draft.revision !== base(meeting).revision || draft.baseSummary !== meeting.summary
}

function put(id: string, draft?: Draft) {
  const byId = new Map(drafts())
  if (draft && (draft.transcript !== undefined || draft.summary !== undefined)) byId.set(id, draft)
  else if (!byId.delete(id)) return
  useMeetingDrafts.setState({ byId })
}

export function editField(meeting: Meeting, field: 'transcript' | 'summary', value: string) {
  const saved = field === 'summary' ? meeting.summary : meeting.transcripts.at(-1)?.text ?? ''
  put(meeting.id, { ...(drafts().get(meeting.id) ?? base(meeting)), [field]: value === saved ? undefined : value })
}

export function rebaseEdits(meeting: Meeting, draft: Draft) {
  if (drafts().get(meeting.id) !== draft) return
  put(meeting.id, { ...base(meeting),
    transcript: draft.transcript !== meeting.transcripts.at(-1)?.text ? draft.transcript : undefined,
    summary: draft.summary !== meeting.summary ? draft.summary : undefined })
}

/** A late save must never clear edits made after the user reopened this tab. */
export function finishEdits(meeting: Meeting, expected: Draft | undefined, carrySummary?: string) {
  if (drafts().get(meeting.id) !== expected) return
  put(meeting.id, carrySummary ? { ...base(meeting), summary: carrySummary } : undefined)
}

export function pruneMeetingDrafts(keep: (botId: string, meetingId: string) => boolean) {
  const current = drafts()
  const byId = new Map([...current].filter(([id, draft]) => keep(draft.botId, id)))
  if (byId.size !== current.size) useMeetingDrafts.setState({ byId })
}
