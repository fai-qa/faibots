import { describe, expect, it, vi } from 'vitest'
import type { Bot, Skill } from '@shared/domain'
import type { DirectoryItem } from '@shared/team'
import { editDraft, selectedSkills, type ChatDraft, type SkillChoice } from '../../lib/composer-draft'
import { skillIssue, skillMenu, skillTargets, skillToken } from './SkillMenu'

const lead = { id: 'lead', handle: 'fai', name: 'fai', skillIds: [] } as unknown as Bot
const other = { ...lead, id: 'reader', name: 'Business', handle: 'reader' }
const bots = new Map([lead, other].map(bot => [bot.id, bot]))
const library: Skill = { id: 'sk_666666', name: 'check-draft', source: 'library', readOnly: false, description: 'تَحليل البيانات', updatedAt: 4, dir: '' }
const item: DirectoryItem = { botId: lead.id, revision: 'a'.repeat(64), readSkill: 'ask', route: 'Model', remaining: null,
  billing: 'Local', skills: [library.name], tools: [], ask: 'always', assign: 'always' }
const choice: SkillChoice = { start: 0, token: '$check-draft', kind: 'skill', specialist: false,
  updatedAt: 4, selection: { botId: lead.id, revision: item.revision, skillId: library.id, name: library.name, skillRevision: 'b'.repeat(64) } }
const draft: ChatDraft = editDraft({ text: '$', attachmentPaths: [] }, '$check-draft ', false, choice)
const lists = new Map([[lead.id, [library]]])
const directory = new Map([[lead.id, item]])

describe('explicit skill choices', () => {
  it('keeps the exact binding across mixed-script edits and draft restore, never infers it from text', () => {
    const prefix = editDraft(draft, 'راجع 🌍 ' + draft.text)
    const edited = editDraft(prefix, prefix.text + 'باللغة العربية')
    // One replacement of the entire message, even with the same token embedded,
    // must not inherit the binding from the old text.
    expect(editDraft(draft, edited.text).skills).toBeUndefined()
    const restored = JSON.parse(JSON.stringify(edited)) as ChatDraft
    expect(selectedSkills(restored)).toEqual([choice.selection])
    expect(restored.skills![0]!.start).toEqual('راجع 🌍 '.length)
    expect(editDraft({ ...draft, skills: undefined }, draft.text).skills).toBeUndefined()
    expect(editDraft(draft, '“' + draft.text + '”').skills).toBeUndefined()
    expect(editDraft(draft, '$check-drafts ').skills).toBeUndefined()
    expect(editDraft(draft, draft.text, true, undefined, { start: 4, end: 8 }).skills).toBeUndefined()
    expect(editDraft(draft, 'copy ' + draft.text, true, undefined, { start: 0, end: 0 }).skills?.[0]?.start).toBe(5)
    expect(() => selectedSkills({ ...draft, text: 'cash $5' })).toThrow()
  })

  it('does not change who gets a skill when an Ask is removed, including an existing group member', () => {
    const selected = { ...draft, skills: [{ ...choice, specialist: true }] }
    expect(skillIssue(selected, [lead, other], directory, lists)).toContain('request')
    const mentioned: ChatDraft = { ...draft, choices: [{ kind: 'bot', role: 'reference', start: 0, token: '@reader', botId: other.id }] }
    expect(skillTargets(mentioned, [lead], lead, bots, 10)).toEqual([lead])
    mentioned.choices![0]!.role = 'assign'
    expect(skillTargets(mentioned, [lead], lead, bots, 10)).toEqual([other, lead])
    expect(skillIssue(draft, [lead], directory, lists)).toBeUndefined()
    expect(skillIssue(draft, [lead], directory, new Map())).toContain('changed')
    expect(skillIssue(draft, [lead], new Map([[lead.id, { ...item, readSkill: 'never' }]]), lists)).toContain('off')
  })

  it('matches Arabic descriptions, distinguishes namesakes and guides recovery without invoking anything', () => {
    const second: Skill = { ...library, id: 'sk_777777', source: 'bot', ownerBotId: lead.id }
    const pick = vi.fn(), manage = vi.fn(), discover = vi.fn()
    const options = skillMenu({ query: 'تحليل', targets: [lead], directory,
      data: { lists: new Map([[lead.id, [library, second]]]), failed: false, retry: vi.fn() },
      draft: { ...draft, skills: undefined }, pick, manage, discover })
    expect(options.map(option => option.badge).slice(0, 2)).toEqual(['Library', 'Private'])
    expect(options[0]?.detail).toContain('Approval required')
    expect(pick).not.toHaveBeenCalled()
    options[1]!.choose()
    expect(pick).toHaveBeenCalledWith(lead, second, item)
    options.at(-2)!.choose()
    options.at(-1)!.choose()
    expect(manage).toHaveBeenCalledWith(lead, false)
    expect(discover).toHaveBeenCalledOnce()
    expect(pick).toHaveBeenCalledOnce()
  })

  it('keeps external titles presentable without making them executable text', () => {
    for (const name of ['2026 NOTES', 'Only a title', 'جدول البيانات', 'A/B or @all', 'ق'.repeat(150)]) {
      const token = skillToken({ ...library, name })
      expect(token).toMatch(/^\$\p{L}[\p{L}\p{M}\p{N}_-]*$/u)
      expect(token.length).toBeLessThanOrEqual(96)
    }
  })
})
