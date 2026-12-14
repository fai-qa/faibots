import type { Bot } from '@shared/domain'
import type { Addressing, DirectoryItem, SpecialistRequest } from '@shared/team'
import type { SkillSelection } from '@shared/selected-skills'
import { isComposerToken } from '@shared/composer-trigger'
import { AT_SIGN } from '@shared/mentions'

export interface BotChoice {
  kind: 'bot'
  role: 'reference' | 'mention' | SpecialistRequest['mode']
  botId: string
  start: number
  token: string
  brief?: string
  deliverable?: string
  shared?: string[]
}

export interface SkillChoice {
  kind: 'skill'
  selection: SkillSelection
  specialist: boolean
  updatedAt: number
  start: number
  token: string
}

export interface ChatDraft {
  text: string
  attachmentPaths: string[]
  replyToId?: string
  choices?: BotChoice[]
  skills?: SkillChoice[]
  /** Pasted @ signs stay literal across edits and restart. */
  literals?: number[]
}

export function specialists(draft: ChatDraft) {
  return draft.choices?.filter(pick => pick.role === 'assign' || pick.role === 'ask') ?? []
}

/** Templates and transcript excerpts have the same authority as pasted text. */
export function appendLiteral(draft: ChatDraft | undefined, text: string): ChatDraft {
  const previous = draft ?? { text: '', attachmentPaths: [] }
  const prefix = previous.text.trim() ? previous.text + '\n\n' : ''
  return editDraft(previous, prefix + text, true, undefined,
    { start: prefix ? previous.text.length : 0, end: previous.text.length })
}

export function addressing(draft: ChatDraft): Addressing {
  const literal = new Set(draft.literals)
  const recipients = []
  for (const pick of draft.choices ?? []) {
    if (pick.role === 'mention') recipients.push({ start: pick.start, botId: pick.botId, handle: pick.token.slice(1) })
    else literal.add(pick.start)
  }
  return { literal: [...literal], recipients }
}

/** Keep anchors attached to their text. Editing a selected word invalidates intent.
 * Use UTF-16 offsets like selectionStart, including in mixed Arabic / English drafts. */
export function editDraft(draft: ChatDraft, text: string, pasted = false, selected?: BotChoice | SkillChoice,
  range?: { start: number; end: number }): ChatDraft {
  const previous = draft.text
  if (!draft.choices?.length && !draft.skills?.length && !draft.literals?.length && !pasted && !selected) return { ...draft, text }
  let start = 0
  while (start < text.length && text[start] === previous[start]) start++
  let oldEnd = previous.length, end = text.length
  while (oldEnd > start && end > start && previous[oldEnd - 1] === text[end - 1]) { oldEnd--; end-- }
  // A longest common prefix loses provenance when "@a" is replaced by
  // "@everyone". Prefer the actual replacement span, including identical text.
  if (range && range.start >= 0 && range.start <= range.end && range.end <= previous.length &&
      text.startsWith(previous.slice(0, range.start)) && text.endsWith(previous.slice(range.end))) {
    start = range.start
    oldEnd = range.end
    end = text.length - (previous.length - oldEnd)
  }
  const move = (offset: number) => offset < start ? offset : offset < oldEnd ? -1 : offset + end - oldEnd
  const literal = new Set((draft.literals ?? []).map(move).filter(i => i >= 0 && AT_SIGN.test(text[i] ?? '')))
  if (pasted) {
    // Inserting the last letters into a typed handle is a paste too.
    let from = start
    if (/[\p{L}\p{M}\p{N}_-]/u.test(text[start] ?? '') || end === start) {
      while (from && /[\p{L}\p{M}\p{N}_-]/u.test(text[from - 1]!)) from--
      if (from && AT_SIGN.test(text[from - 1]!)) from--
    }
    for (let i = from; i < end; i++) if (AT_SIGN.test(text[i]!)) literal.add(i)
  }
  const choices: BotChoice[] = []
  for (const pick of draft.choices ?? []) {
    const next = move(pick.start)
    if (next < 0) continue
    if (selected?.start === next) continue
    if (literal.has(next) || !isComposerToken(text, next, pick.token)) {
      if (text[next] === '@') literal.add(next)
    } else choices.push({ ...pick, start: next })
  }
  const skills: SkillChoice[] = []
  for (const pick of draft.skills ?? []) {
    const next = move(pick.start)
    // Replacing even one part of a token with identical clipboard text revokes
    // the binding. Untouched prefixes and suffixes keep their original identity.
    if (pasted && start < pick.start + pick.token.length && oldEnd > pick.start) continue
    if (next >= 0 && next !== selected?.start && isComposerToken(text, next, pick.token)) {
      skills.push({ ...pick, start: next })
    }
  }
  if (selected?.kind === 'bot' && isComposerToken(text, selected.start, selected.token)) {
    literal.delete(selected.start)
    choices.push(selected)
  }
  if (selected?.kind === 'skill' && isComposerToken(text, selected.start, selected.token)) skills.push(selected)
  return { ...draft, text, choices: choices.length ? choices.sort((a, b) => a.start - b.start) : undefined,
    skills: skills.length ? skills.sort((a, b) => a.start - b.start) : undefined,
    literals: literal.size ? [...literal] : undefined }
}

export function selectedSkills(draft: ChatDraft): SkillSelection[] | undefined {
  if (!draft.skills?.length) return
  return draft.skills.map(item => {
    if (!isComposerToken(draft.text, item.start, item.token)) throw new Error('A skill reference changed. Remove it and select it again.')
    return item.selection
  })
}

/** Start with only the instruction after this recipient. Never include a quoted reply,
 * previous chat entry or another specialist's assignment in this default. */
export function suggestedBrief(draft: ChatDraft, recipient: BotChoice): string {
  const jobs = specialists(draft)
  if (jobs.length === 1) {
    return (draft.text.slice(0, recipient.start) + draft.text.slice(recipient.start + recipient.token.length)).trim()
  }
  const next = jobs.find(item => item.start > recipient.start)
  return draft.text.slice(recipient.start + recipient.token.length, next?.start)
    .replace(/\s+(?:and\s+)?(?:ask|assign|and|واسأل|واطلب)\s*$/i, '').trim()
}

export function directorySearch(value: string): string {
  return value.normalize('NFKD').replace(/[\p{M}ـ]/gu, '').replace(/[ىئ]/g, 'ي').toLowerCase().replace(/[-_ ]+/g, ' ').trim()
}

export function findPeople(query: string, bots: Bot[], directory: Map<string, DirectoryItem>, members: Bot[], recent: Map<string, number>) {
  const q = directorySearch(query)
  const here = new Set(members.map(member => member.id))
  return bots.flatMap(bot => {
    if (bot.availability === 'archived') return []
    const info = directory.get(bot.id)
    const keys = [directorySearch(bot.handle), directorySearch(bot.name)]
    const about = [bot.label, bot.description, ...info?.skills ?? [], ...info?.tools ?? []]
    const rank = !q ? 2 : keys.includes(q) ? 0 : keys.some(key => key.startsWith(q)) ? 1 :
      keys.some(key => key.includes(q)) ? 2 : about.some(key => directorySearch(key).includes(q)) ? 3 : 4
    return rank === 4 ? [] : [{ bot, rank, here: here.has(bot.id), recent: recent.get(bot.id) ?? 0 }]
  }).sort((a, b) => a.rank - b.rank || Number(b.here) - Number(a.here) || b.recent - a.recent ||
    Number(b.bot.isPrimary) - Number(a.bot.isPrimary) || a.bot.name.localeCompare(b.bot.name))
}
