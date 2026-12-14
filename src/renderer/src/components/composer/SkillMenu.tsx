import { useEffect, useState } from 'react'
import { BookOpen, Library, LockKeyhole, RefreshCw, Settings2, Store, Users } from 'lucide-react'
import type { Bot, Skill } from '@shared/domain'
import type { DirectoryItem } from '@shared/team'
import { MAX_SELECTED_SKILLS } from '@shared/selected-skills'
import { invoke } from '../../lib/bridge'
import { directorySearch, specialists, type ChatDraft } from '../../lib/composer-draft'
import { skillSourceLabel } from '../../lib/skill-source'
import { useData } from '../../store/data'
import type { Suggestion } from './ComposerMenu'

export type SkillLists = Map<string, Skill[]>

/** Keep each option tied to an actual recipient. A reference alone never adds a bot. */
export function skillTargets(draft: ChatDraft, members: Bot[], lead: Bot | undefined, bots: Map<string, Bot>, caret: number) {
  const selected = specialists(draft)
  const preferred = draft.choices?.filter(p => p.role !== 'reference' && p.start < caret).at(-1)?.botId
  const candidates = selected.length ? selected.map(p => bots.get(p.botId)) : members
  const unique = new Map<string, Bot>()
  for (const bot of [lead, ...candidates]) if (bot) unique.set(bot.id, bot)
  return [...unique.values()].sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred))
}

/** Read only the relevant assignments, using the same list as the Skills tab.
 * Changes are event-driven, and a late response never replaces a newer list. */
export function useAssignedSkills(enabled: boolean, targets: Bot[]) {
  const key = enabled ? JSON.stringify(targets.map(b => [b.id, b.skillIds]).sort(([a], [b]) => String(a).localeCompare(String(b)))) : ''
  const version = useData(s => s.versions.skills)
  const [load, setLoad] = useState<{ key: string; version: number; items?: SkillLists }>()
  const [retry, refresh] = useState(0)
  useEffect(() => {
    if (!key) { setLoad(undefined); return }
    let current = true
    const ids = (JSON.parse(key) as [string, string[]][]).map(([id]) => id)
    void Promise.all(ids.map(async botId => [botId, await invoke('skills:list', { botId })] as const))
      .then(rows => { if (current) setLoad({ key, version, items: new Map(rows) }) })
      .catch(() => { if (current) setLoad({ key, version }) })
    return () => { current = false }
  }, [key, version, retry])
  const result = load?.key === key && load.version === version ? load : undefined
  return { lists: result?.items, failed: !!result && !result.items, retry() { setLoad(undefined); refresh(n => n + 1) } }
}

/** Imported skill titles need not be valid prose tokens. Keep the full name
 * on the selection, and never resolve the displayed shorthand by name. */
export function skillToken(skill: Skill) {
  const short = skill.name.trim().toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-')
    .replace(/^[^\p{L}\p{N}]+|[-_]+$/gu, '').slice(0, 88)
  return '$' + (/^\p{L}/u.test(short) ? short : 'skill-' + skill.id.slice(-6))
}

export function skillIssue(draft: ChatDraft, targets: Bot[], directory: Map<string, DirectoryItem>, lists?: SkillLists) {
  const first = draft.skills?.[0]
  const jobs = specialists(draft)
  for (const pick of draft.skills ?? []) {
    const { botId, name, skillId, revision } = pick.selection
    if (!targets.some(bot => bot.id === botId)) return 'A selected bot is no longer part of this request. Remove its skill or choose the bot again.'
    if (pick.specialist !== jobs.some(job => job.botId === botId)) return 'The request for this skill changed. Remove the skill and choose it again.'
    if (!jobs.length && first?.selection.botId !== botId) return 'Choose one group member for skills or use Ask once.'
    const item = directory.get(botId)
    if (!item || !lists) return 'Checking selected skills…'
    if (item.issue) return item.issue
    if (item.readSkill === 'never') return 'Reading skills is off. Check this bot’s Tools or remove its skill.'
    if (item.revision !== revision) return 'The bot or model changed. Remove the skill and choose it again.'
    const skill = lists.get(botId)?.find(s => s.id === skillId)
    if (!skill || skill.name !== name || skill.updatedAt !== pick.updatedAt)
      return `${pick.token} changed or is no longer assigned. Remove it and select again with $.`
  }
}

interface Options {
  query: string
  targets: Bot[]
  directory: Map<string, DirectoryItem>
  data: ReturnType<typeof useAssignedSkills>
  draft: ChatDraft
  pick(bot: Bot, skill: Skill, item: DirectoryItem): void
  manage(bot: Bot, tools: boolean): void
  expand?: () => void
  discover(): void
}

export function skillMenu({ query, targets, directory, data, draft, pick, manage, expand, discover }: Options): Suggestion[] {
  const q = directorySearch(query)
  const results: Suggestion[] = []
  if (data.failed) results.push({ id: 'skills-retry', title: 'Retry loading skills', icon: <RefreshCw size={17}/>,
    detail: 'Could not read skill assignments', choose: data.retry })
  else if (!data.lists) return [{ id: 'skill-loading', title: 'Loading skills…', icon: <BookOpen size={17}/>,
    unavailable: 'Checking current assignments', detail: '', choose() {} }]
  for (const bot of targets) {
    const item = directory.get(bot.id)
    const rows = data.lists?.get(bot.id) ?? []
    const match = rows.filter(s => directorySearch([s.name, s.description, bot.name, bot.handle, skillSourceLabel(s)].join(' ')).includes(q))
    match.sort((a, b) => Number(directorySearch(b.name).startsWith(q)) - Number(directorySearch(a.name).startsWith(q)))
    for (const skill of match) {
      const selected = draft.skills?.some(p => p.selection.botId === bot.id && p.selection.name.toLowerCase() === skill.name.toLowerCase())
      const unavailable = !item ? 'Checking bot setup…' : item.issue ?? (item.readSkill === 'never' ?
        'Reading skills is off. Open Tools below.' : selected ? 'A skill with this name is already selected for this bot' :
        (draft.skills?.length ?? 0) >= MAX_SELECTED_SKILLS ? 'Remove a skill to choose another.' : undefined)
      let source = skillSourceLabel(skill)
      if (rows.some(s => s.id !== skill.id && s.name === skill.name && skillSourceLabel(s) === source)) source += ' · ' + skill.id.slice(-6)
      results.push({ id: 'skill:' + bot.id + ':' + skill.id, title: skill.name + ' · @' + bot.handle, badge: source,
        detail: [item?.readSkill === 'ask' && 'Approval required', skill.description || 'Apply these instructions for this message'].filter(Boolean).join(' · '),
        icon: skill.source === 'bot' ? <LockKeyhole size={17}/> : <BookOpen size={17}/>, unavailable,
        choose: () => { if (item && !unavailable) pick(bot, skill, item) } })
    }
  }
  if (!results.length) results.push({ id: 'skills-empty', title: q ? 'No matching skills' : 'No assigned skills', icon: <Library size={17}/>,
    unavailable: targets.length ? 'Manage assignments or browse the marketplace.' : 'Choose a bot for this chat first.', detail: '', choose() {} })
  if (expand) results.push({ id: 'skills-more', title: 'Show skills for all selected bots', detail: 'Include the coordinator and other participants',
    icon: <Users size={17}/>, choose: expand })
  for (const bot of targets) {
    const tools = directory.get(bot.id)?.readSkill === 'never'
    results.push({ id: 'skills-manage:' + bot.id, title: (tools ? 'Check tools for @' : 'Manage skills for @') + bot.handle,
      icon: <Settings2 size={17}/>, detail: tools ? 'Review this bot’s skill permission' : 'Create, import or assign skills',
      choose: () => manage(bot, tools) })
  }
  results.push({ id: 'skills-store', title: 'Browse the marketplace', detail: 'Explore reusable skills and specialist bots',
    icon: <Store size={17}/>, choose: discover })
  return results
}
