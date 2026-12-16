// @mention parsing for conversations (docs/ARCHITECTURE.md#group-turns).
//
// Each member answers to four kinds of handle, case-insensitive: its @handle, its full name,
// its name without spaces, and the first word of its name. "@everyone" and "@all" address every
// member. A handle shared by two members at the same rank (two bots whose names both start with
// "Research", say) is ambiguous and addresses nobody; a better-ranked match wins over a worse one.
// Only whole references in prose can route a message.

import type { Bot, Id } from './domain'
import { isComposerToken, referenceBoundaries, referenceProse } from './composer-trigger'
import type { Addressing } from './team'

export const EVERYONE_HANDLES = ['everyone', 'all'] as const
export const AT_SIGN = /[@＠﹫]/

export interface ParsedMentions {
  ids: Id[]
  everyone: boolean
}

type Member = Pick<Bot, 'id' | 'name' | 'handle'>

/** Lower-case and strip accents, so "Zoë" matches "@zoe" as well as "@zoë". */
function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
}

/** The handles a member answers to, best rank first (0 = @handle, 3 = first word). */
export function handlesOf(member: Member): { handle: string; rank: number }[] {
  const name = fold(member.name.trim()).replace(/\s+/g, ' ')
  const candidates = [
    { handle: fold(member.handle.replace(/^@/, '')), rank: 0 },
    { handle: name, rank: 1 },
    { handle: name.replace(/\s+/g, ''), rank: 2 },
    { handle: name.split(' ')[0] ?? '', rank: 3 }
  ]
  const seen = new Set<string>()
  return candidates.filter((c) => {
    if (!c.handle || seen.has(c.handle)) return false
    seen.add(c.handle)
    return true
  })
}

/** handle -> the member it resolves to, or null when it is ambiguous. */
export function buildHandleIndex(members: Member[]): Map<string, Id | null> {
  const best = new Map<string, { rank: number; ids: Set<Id> }>()
  for (const member of members) {
    for (const { handle, rank } of handlesOf(member)) {
      const current = best.get(handle)
      if (!current || rank < current.rank) best.set(handle, { rank, ids: new Set([member.id]) })
      else if (rank === current.rank) current.ids.add(member.id)
    }
  }
  const index = new Map<string, Id | null>()
  for (const [handle, { ids }] of best) index.set(handle, ids.size === 1 ? [...ids][0]! : null)
  return index
}

export function parseMentions(text: string, members: Member[]): ParsedMentions {
  // Fold before masking so a fullwidth ＠ in a literal never becomes a live mention.
  const raw = fold(text)
  if (!raw.includes('@')) return { ids: [], everyone: false }
  const folded = referenceProse(raw)
  const index = buildHandleIndex(members)
  // @everyone and @all are reserved: they always address every member, even a bot named "All".
  for (const reserved of EVERYONE_HANDLES) index.delete(reserved)
  // Longest handles first, so "@research lead" wins over "@research".
  const handles = [...index.keys(), ...EVERYONE_HANDLES].sort((a, b) => b.length - a.length)
  const ids: Id[] = []
  let everyone = false

  for (let i = folded.indexOf('@'); i !== -1; i = folded.indexOf('@', i + 1)) {
    const handle = handles.find(h => folded.startsWith(h, i + 1) && referenceBoundaries(folded, i, i + 1 + h.length))
    if (!handle) continue
    if ((EVERYONE_HANDLES as readonly string[]).includes(handle)) {
      everyone = true
      continue
    }
    const id = index.get(handle)
    if (id && !ids.includes(id)) ids.push(id)
  }
  return { ids, everyone }
}

/** An explicitly selected handle wins over a longer alias in the following words.
 * Validate against the exact original text before parsing any remaining prose. */
export function resolveAddressing(text: string, members: Member[], { literal, recipients }: Addressing): ParsedMentions {
  const chars = text.split('')
  for (const index of literal) if (AT_SIGN.test(chars[index] ?? '')) chars[index] = ' '
  const ids = new Set<string>()
  for (const { botId, start, handle } of recipients) {
    const current = members.find(bot => bot.id === botId)
    if (!current || current.handle !== handle || chars[start] !== '@' ||
        !isComposerToken(text, start, '@' + handle) || EVERYONE_HANDLES.some(word => word === handle)) {
      throw new Error('A selected group member changed. Pick the member again before sending.')
    }
    chars[start] = ' '
    ids.add(botId)
  }
  const parsed = parseMentions(chars.join(''), members)
  for (const id of parsed.ids) ids.add(id)
  return { ids: [...ids], everyone: parsed.everyone }
}

// Keep ID-only requests. An older renderer might have inferred a hint from a literal
// or a prefix such as @writer in @writer-team. Only the prose parser may resolve those.
export function resolveMentionHints(text: string, members: Member[], ids: Id[], everyone: boolean): ParsedMentions {
  const parsed = parseMentions(text, members)
  if (!ids.length && !everyone) return parsed
  const raw = fold(text)
  const referenced = (handle: string) => raw.includes('@' + handle)
  const selected = ids.filter(id => {
    const member = members.find(m => m.id === id)
    return member && !handlesOf(member).some(({ handle }) => referenced(handle))
  })
  return {
    ids: [...new Set([...selected, ...parsed.ids])],
    everyone: parsed.everyone || (everyone && !EVERYONE_HANDLES.some(referenced))
  }
}
