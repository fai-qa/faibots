import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Conversation, GroupTurnPolicy } from '@shared/domain'
import { seedMockData } from '../../lib/mock-seed'
import { useData } from '../../store/data'
import { ChatView } from './ChatView'

// Server rendering normally reads Zustand's original snapshot. Use the current
// disposable test state so the actual empty conversation renders each policy.
vi.mock('../../store/data', async (original) => {
  const module = await original<typeof import('../../store/data')>()
  return { ...module, useData: Object.assign(
    (selector: (state: ReturnType<typeof module.useData.getState>) => unknown) => selector(module.useData.getState()),
    module.useData
  ) }
})

function emptyGroup(policy: GroupTurnPolicy): string {
  const seed = seedMockData(0)
  const bots = seed.bots.slice(0, 2)
  const conv: Conversation = {
    id: 'launch-group', kind: 'group', title: 'Launch team', botIds: bots.map(bot => bot.id),
    notes: '', group: { turnPolicy: policy, maxRounds: 1, maxBotPosts: 8, allowBotToBot: true, parallel: false },
    createdAt: 0, updatedAt: 0, lastEntryAt: 0, unreadCount: 0
  }
  useData.setState({ bots, botMap: new Map(bots.map(bot => [bot.id, bot])), entries: { [conv.id]: [] }, conversations: [conv] })
  return renderToStaticMarkup(<ChatView conv={conv} />)
}

describe('empty group guidance', () => {
  it('describes everyone-reading groups', () => {
    expect(emptyGroup('open')).toContain('Every bot reads each message')
  })
  it('describes mention-based replies without promising every bot reads', () => {
    const html = emptyGroup('mentions')
    expect(html).toContain('@mention bots to choose who replies')
    expect(html).toContain('Without a mention, the main bot or first member answers')
    expect(html).not.toContain('Only @mentioned bots reply')
    expect(html).not.toContain('Everyone here reads each message')
  })
  it('describes direct-model selection and mention fallback when routing is unavailable', () => {
    const html = emptyGroup('router')
    expect(html).toContain('The default direct model picks who answers')
    expect(html).toContain('If routing is unavailable, @mention a bot to choose directly')
    expect(html).not.toContain('Everyone here reads each message')
  })
})
