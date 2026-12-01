import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KnowledgeProposal } from '@shared/knowledge-review'
import { installTestDom } from '../chat/test-dom'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), navigate: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: (error: Error) => error.message }))
vi.mock('../../store/ui', () => ({ navigate: mocks.navigate }))
import { KnowledgeSourceLink } from './KnowledgeReviewTab'

let root: Root, host: HTMLDivElement
const proposal: KnowledgeProposal = { id: 'proposal', botId: 'bot', change: { kind: 'memory-fact', text: 'Reviewed text' }, before: '', status: 'pending', createdAt: 0, updatedAt: 0 }
beforeEach(async () => {
  installTestDom(); mocks.invoke.mockReset(); mocks.navigate.mockReset()
  host = document.createElement('div'); document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client'); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.parentNode?.removeChild(host) })
const render = async (source?: KnowledgeProposal['source']) => act(async () => root.render(<KnowledgeSourceLink proposal={{ ...proposal, source }} />))
const open = async () => act(async () => { host.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

describe('review source navigation', () => {
  it('checks live access before opening the source chat', async () => {
    mocks.invoke.mockResolvedValue({ conversationId: 'chat', turnId: 'turn', entryId: 'message' })
    await render({ kind: 'tool', available: true }); await open()
    expect(mocks.invoke).toHaveBeenCalledWith('knowledge:source', { botId: 'bot', id: 'proposal' })
    expect(mocks.navigate).toHaveBeenCalledWith({ kind: 'conversation', id: 'chat' })
  })
  it('keeps the review open when a source disappears after the list loaded', async () => {
    mocks.invoke.mockRejectedValue(new Error('The source conversation or message is no longer available to this bot.'))
    await render({ kind: 'tool', available: true }); await open()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('no longer available')
    expect(mocks.navigate).not.toHaveBeenCalled()
    expect(host.querySelector('button')?.hasAttribute('disabled')).toBe(false)
  })
  it('never invents a link for a legacy, manual or unavailable source', async () => {
    for (const [source, copy] of [
      [undefined, 'Source was not recorded'], [{ kind: 'legacy' }, 'Source was not recorded'],
      [{ kind: 'manual' }, 'Created by you'], [{ kind: 'tool', available: false }, 'no longer available']
    ] as const) {
      await render(source)
      expect(host.textContent).toContain(copy)
      expect(host.querySelector('button')).toBeNull()
    }
    expect(mocks.invoke).not.toHaveBeenCalled(); expect(mocks.navigate).not.toHaveBeenCalled()
  })
})
