import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { MAX_SKILL_CHARS } from '@shared/domain'
import type { SkillEditInput, SkillEditPreview, SkillEditSnapshot } from '@shared/skill-review'
import type { SkillService } from '../contracts'
import { MAX_SKILL_DESCRIPTION, slugifySkillName } from './naming'
import { parseSkillFile, stringField } from './frontmatter'

const inputSchema = z.object({
  id: z.string().min(1).max(200).optional(), ownerBotId: z.string().min(1).max(200).optional(),
  name: z.string().trim().min(1).max(200), description: z.string().trim().min(1).max(MAX_SKILL_DESCRIPTION),
  body: z.string().min(1).max(MAX_SKILL_CHARS).refine((s) => !!s.trim(), 'A skill needs instructions')
}).strict()

/** Editor-only optimistic concurrency and review. Existing bot skill tools retain their API. */
export function createSkillReviewService({ skills }: { skills: SkillService }) {
  const plans = new Map<string, { input: SkillEditInput; revision?: string; expires: number }>()
  const read = (id: string): SkillEditSnapshot => {
    skills.rescan()
    let skill
    try { skill = skills.get(id) } catch { throw new Error('This skill was removed or is no longer readable. Your draft has been kept.') }
    const file = readdirSync(skill.dir).find((name) => name.toLowerCase() === 'skill.md')
    if (!file) throw new Error('This skill was removed. Your draft has been kept.')
    const raw = readFileSync(join(skill.dir, file))
    const parsed = parseSkillFile(raw.toString('utf8'))
    skill = { ...skill, name: stringField(parsed.data, 'name') ?? skill.name, description: stringField(parsed.data, 'description') ?? '', body: parsed.body }
    const revision = createHash('sha256').update(raw).update(JSON.stringify(skill.resources)).digest('hex')
    return { skill, revision }
  }
  const current = (id: string, expectedRevision?: string) => {
    const snapshot = read(id)
    if (!expectedRevision || snapshot.revision !== expectedRevision) throw new Error('This skill changed since you opened it. Load the latest version for comparison; your draft has been kept.')
    if (snapshot.skill.readOnly) throw new Error('This skill is read-only. Import a copy to edit it.')
    return snapshot
  }
  return {
    read,
    preview(request: { input: SkillEditInput; expectedRevision?: string }): SkillEditPreview {
      const input = inputSchema.parse(request.input)
      input.name = slugifySkillName(input.name)
      if (!input.name) throw new Error('Use at least one letter or number for the skill name')
      const snapshot = input.id ? current(input.id, request.expectedRevision) : undefined
      if (snapshot && input.ownerBotId !== snapshot.skill.ownerBotId) throw new Error('The owner of an existing skill cannot change')
      skills.rescan()
      if (skills.list().some((s) => s.id !== input.id && s.source !== 'external' && s.ownerBotId === input.ownerBotId && s.name === input.name)) throw new Error(`A skill named "${input.name}" already exists`)
      for (const [token, plan] of plans) if (plan.expires < Date.now()) plans.delete(token)
      if (plans.size >= 20) plans.delete(plans.keys().next().value!)
      const token = randomUUID()
      plans.set(token, { input, revision: snapshot?.revision, expires: Date.now() + 10 * 60_000 })
      return { token, original: snapshot ? { name: snapshot.skill.name, description: snapshot.skill.description, body: snapshot.skill.body } : null,
        modified: { name: input.name, description: input.description, body: input.body } }
    },
    apply(token: string) {
      const plan = plans.get(token)
      if (!plan || plan.expires < Date.now()) throw new Error('This review expired. Review the changes again; your draft has been kept.')
      plans.delete(token)
      if (plan.input.id) current(plan.input.id, plan.revision)
      // Synchronous read/check/write: no other IPC operation can interleave here.
      return skills.save(plan.input)
    },
    delete(id: string, expectedRevision: string) {
      current(id, expectedRevision)
      skills.delete(id)
    }
  }
}
