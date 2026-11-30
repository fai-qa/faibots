import type { Skill, SkillWithBody } from './domain'

export interface SkillEditFields { name: string; description: string; body: string }
export interface SkillEditInput extends SkillEditFields { id?: string; ownerBotId?: string }
export interface SkillEditSnapshot { skill: SkillWithBody; revision: string }
export interface SkillEditPreview { token: string; original: SkillEditFields | null; modified: SkillEditFields }
export interface SkillReviewInvoke {
  'skills:read-for-edit': { req: { id: string }; res: SkillEditSnapshot }
  'skills:preview-edit': { req: { input: SkillEditInput; expectedRevision?: string }; res: SkillEditPreview }
  'skills:apply-edit': { req: { token: string }; res: Skill }
  'skills:delete-reviewed': { req: { id: string; expectedRevision: string }; res: void }
}
export const SKILL_REVIEW_CHANNELS = ['skills:read-for-edit', 'skills:preview-edit', 'skills:apply-edit', 'skills:delete-reviewed'] as const
