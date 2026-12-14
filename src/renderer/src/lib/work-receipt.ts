import type { ToolCallInfo } from '@shared/domain'
import type { WorkState } from '@shared/work-brief'

export const stateLabels = {
  waiting: 'Waiting for specialists', active: 'In progress', needs_input: 'Needs your answer', review: 'Ready for review',
  accepted: 'Accepted', cancelled: 'Cancelled'
} as const

/** The activity trail describes each step at the time it happened. Keep the
 * underlying tool result intact for the next turn and detailed inspection. */
export function workReceipt(call: ToolCallInfo) {
  const text = call.resultText?.trim()
  if (!text || call.status !== 'done' || (call.toolName !== 'plan_work' && call.toolName !== 'review_work')) return text
  try {
    const item = JSON.parse(text)
    if (typeof item?.state !== 'string' || !Object.hasOwn(stateLabels, item.state) ||
        !Number.isSafeInteger(item.revision) || typeof item.id !== 'string') return text
    const state = item.state as WorkState
    const partial = (state === 'review' || state === 'accepted') && item.partial === true
    return [typeof item.objective === 'string' && item.objective, 'Revision ' + item.revision,
      stateLabels[state], partial && 'Partial result', state === 'needs_input' && typeof item.question === 'string' && item.question]
      .filter(Boolean).join(' · ')
  } catch {
    return text
  }
}
