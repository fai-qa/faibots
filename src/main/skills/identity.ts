import { createHash } from 'node:crypto'
import type { SkillWithBody } from '@shared/domain'
import type { SkillSelection } from '@shared/selected-skills'
import type { SkillService } from '../contracts'

// Directory-derived skill IDs can be reused. Pin the actual instructions and
// file listing the tool will return. Reading a resource still needs file access.
export function skillRevision(skill: SkillWithBody): string {
  return createHash('sha256').update(JSON.stringify([
    skill.id, skill.ownerBotId, skill.source, skill.name, skill.description,
    skill.updatedAt, skill.body, skill.resources
  ])).digest('hex')
}

/** Name-based model calls still require a unique match. An explicit user pick
 * instead identifies one assigned ID, including a particular namesake. */
export function selectedVersion(skills: SkillService, botId: string, pick: SkillSelection): SkillWithBody {
  const changed = 'The selected skill changed or is no longer assigned. Remove it and select it again.'
  if (pick.botId !== botId || !skills.list(botId).some(s => s.id === pick.skillId && s.name === pick.name))
    throw new Error(changed)
  let item: SkillWithBody
  try { item = skills.get(pick.skillId) } catch { throw new Error(changed) }
  if (item.id !== pick.skillId || item.name !== pick.name || skillRevision(item) !== pick.skillRevision)
    throw new Error(changed)
  return item
}

export function selectedInstructions(item: SkillWithBody) {
  const files = item.resources.length ? '\n\nAvailable with read_file, subject to permission:\n' +
    item.resources.map(file => `skill://${item.id}/${file}`).join('\n') : ''
  return `# Skill: ${item.name}\n${item.description}\n\n${item.body.trim()}${files}`
}
