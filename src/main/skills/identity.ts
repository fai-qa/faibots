import { createHash } from 'node:crypto'
import type { SkillWithBody } from '@shared/domain'

// Directory-derived skill IDs can be reused. Pin the actual instructions and
// file listing the tool will return. Reading a resource still needs file access.
export function skillRevision(skill: SkillWithBody): string {
  return createHash('sha256').update(JSON.stringify([
    skill.id, skill.ownerBotId, skill.source, skill.name, skill.description,
    skill.updatedAt, skill.body, skill.resources
  ])).digest('hex')
}
