import type { Recipient } from './team'

/** Only an explicit picker selection is executable. A dollar sign is ordinary text. */
export const MAX_SELECTED_SKILLS = 6
export const MAX_SELECTED_CHARS = 24_000

export interface SkillPreview extends Recipient {
  skillId: string
  name: string
  updatedAt: number
}

export interface SkillSelection extends Recipient {
  skillId: string
  name: string
  skillRevision: string
}

/** The chat records intent. A separate tool receipt establishes what actually loaded. */
export type SkillReceipt = Pick<SkillSelection, 'botId' | 'name' | 'skillId'> & { handle: string }
