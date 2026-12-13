import { describe, expect, it } from 'vitest'
import type { Bot, Conversation } from '@shared/domain'
import { sidebarOrder, sidebarSections } from './sidebar'

const bot = (id: string, patch: Partial<Bot> = {}): Bot => ({
  id, name: id, handle: id.toLowerCase(), label: '', createdAt: 1, ...patch
} as Bot)

describe('bot availability in the sidebar', () => {
  const bots = [
    bot('fai', { isPrimary: true }), bot('Paused', { availability: 'paused', pinned: true }),
    bot('Hidden', { hidden: true }), bot('Analyst', { availability: 'archived', pinned: true }),
    bot('Writer', { availability: 'archived', hidden: true }), bot('Editor')
  ]
  const history = [
    { id: 'dm', kind: 'dm', botIds: ['Writer'] },
    { id: 'group', kind: 'group', title: '', botIds: ['Writer', 'Analyst'] }
  ] as Conversation[]

  it('keeps archived bot chats reachable without putting them in the roster or hotkey order', () => {
    const sections = sidebarSections(bots, history)
    expect(sections.bots.map(row => row.bot?.id)).toEqual(['Editor'])
    expect(sections.hidden.map(row => row.bot?.id)).toEqual(['Hidden'])
    expect(sections.archived.map(row => row.bot?.id)).toEqual(['Analyst', 'Writer'])
    expect(sections.archived[1]?.conv?.id).toBe('dm')
    expect(sidebarOrder(bots, history).map(row => row.key)).toEqual(['bot:fai', 'bot:Paused', 'bot:Editor', 'group:group'])
    const search = sidebarSections(bots, history, 'writer')
    expect(search.archived.map(row => row.key)).toEqual(['bot:Writer'])
    expect(search.groups.map(row => row.key)).toEqual(['group:group'])
  })

  it('restores the old hidden and pinned sections independently of availability', () => {
    const restored = bots.map(b => ({ ...b, availability: 'active' as const }))
    const sections = sidebarSections(restored, history)
    expect(sections.pinned.map(row => row.bot?.id)).toEqual(['Paused', 'Analyst'])
    expect(sections.hidden.map(row => row.bot?.id)).toEqual(['Hidden', 'Writer'])
    expect(sections.archived).toEqual([])
  })
})
