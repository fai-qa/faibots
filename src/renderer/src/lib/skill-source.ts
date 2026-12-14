import type { Skill } from '@shared/domain'

/** Home-relative root only, so two skills with one name can be told apart without a username. */
export function skillSourceLabel(skill: Pick<Skill, 'source' | 'dir'>): string {
  if (skill.source === 'library') return 'Library'
  if (skill.source === 'bot') return 'Private'
  const parts = skill.dir.split(/[\\/]+/).filter((part) => part.length > 0)
  const parent = parts.at(-2)
  const above = parent?.toLowerCase() === 'skills' ? parts.at(-3) : undefined
  const root = isDotRoot(above) ? above : [...parts].reverse().find(isDotRoot)
  return root ? `~/${root}` : 'External'
}

function isDotRoot(part: string | undefined): part is string {
  return !!part && part.startsWith('.') && part !== '.' && part !== '..'
}
