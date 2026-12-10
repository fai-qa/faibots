import type { BotLiveState, BotPhase } from '@shared/domain'

const phaseLabels: Record<BotPhase, string> = {
  idle: 'Ready',
  reading: 'Reading the conversation',
  thinking: 'Waiting for the model',
  typing: 'Writing a reply',
  tool: 'Running a tool',
  waiting: 'Waiting for your input'
}

/** A label changes when the runtime reports a new action. */
export function activityLabel(state: Pick<BotLiveState, 'phase' | 'activity'>): string {
  return state.activity?.trim() || phaseLabels[state.phase]
}

export const PHASE_RANK: Record<BotPhase, number> = {
  waiting: 5,
  tool: 4,
  typing: 3,
  thinking: 2,
  reading: 1,
  idle: 0
}
