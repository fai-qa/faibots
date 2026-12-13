import { describe, expect, it } from 'vitest'
import { resolveAddressing } from '@shared/mentions'
import type { Bot } from '@shared/domain'
import type { DirectoryItem } from '@shared/team'
import { addressing, appendLiteral, editDraft, findPeople, suggestedBrief, type BotChoice, type ChatDraft } from './composer-draft'

const draft = (text: string): ChatDraft => ({ text, attachmentPaths: ['private.txt'] })
const pick: BotChoice = { kind: 'bot', role: 'ask', token: '@bot', start: 0, botId: 'first' }
const selected = editDraft(draft('@b'), '@bot ', false, pick)

describe('draft intent', () => {
  it.each(['@everyone', '﹫everyone', '＠everyone'])('preserves literal %s when replacing identical prefixes, through edits and reload', text => {
    const before = text.slice(0, 4)
    const replaced = editDraft(draft(before), text, true, undefined, { start: 0, end: before.length })
    const mixed = editDraft(replaced, '🌍 مرحبا، ' + text + ' please', true)
    const serialized = JSON.parse(JSON.stringify(mixed)) as ChatDraft
    expect(resolveAddressing(serialized.text, [], addressing(serialized)).everyone).toBe(false)
    expect(resolveAddressing(text, [], addressing(replaced)).everyone).toBe(false)
    const same = editDraft(draft(text), text, true, undefined, { start: 0, end: text.length })
    expect(addressing(same).literal).toEqual([0])
    const suffix = editDraft(draft(before), text, true)
    expect(addressing(suffix).literal).toEqual([0])
  })

  it('never converts edited, pasted or quoted selections into free standing group mentions', () => {
    expect(selected.choices).toEqual([pick])
    const changed = editDraft(selected, '@bot2 ')
    expect(changed.choices).toBeUndefined()
    expect(changed.literals).toEqual([0])
    const quoted = editDraft(selected, '“@bot ')
    expect(quoted.choices).toBeUndefined()
    expect(quoted.literals).toEqual([1])
    const pasted = editDraft(selected, '@bot ', true, undefined, { start: 0, end: 5 })
    expect(pasted.choices).toBeUndefined()
    expect(pasted.literals).toEqual([0])
    const deleted = editDraft(selected, '')
    expect(deleted.choices).toBeUndefined()
    expect(deleted.attachmentPaths).toEqual(['private.txt'])
  })

  it('preserves stable identities and limits each suggested brief to its recipient', () => {
    const one = editDraft(selected, '@bot check the file and ask @other write a note', false, {
      ...pick, start: 28, token: '@other', botId: 'second', role: 'assign'
    })
    const moved = editDraft(one, 'fai, ' + one.text)
    expect(moved.choices?.map(p => p.botId)).toEqual(['first', 'second'])
    expect(moved.choices?.map(p => suggestedBrief(moved, p))).toEqual(['check the file', 'write a note'])
    expect(appendLiteral(one, 'Quote @everyone').choices).toEqual(one.choices)
    const excerpt = appendLiteral(undefined, 'Quote @everyone')
    expect(resolveAddressing(excerpt.text, [], addressing(excerpt)).everyone).toBe(false)
  })

  it('searches live assignments, connections and Arabic descriptions while excluding archived bots', () => {
    const hidden = { id: 'h', handle: 'h', name: 'Hidden', label: '', description: '', availability: 'archived' } as Bot
    const live = { id: 'b', handle: 'review', name: 'Reviewer', label: '', description: 'تَحْلِيل الأرقام' } as Bot
    const info = new Map([['b', { skills: ['Calculate margins'], tools: ['Records'] } as DirectoryItem]])
    for (const term of ['تحليل', 'الارقام', 'margin', 'records', 'REVIEW', '']) {
      expect(findPeople(term, [hidden, live], info, [], new Map()).map(hit => hit.bot.id)).toEqual(['b'])
    }
    info.clear()
    expect(findPeople('margins', [live], info, [], new Map())).toEqual([])
  })
})
