import { act } from 'react'
import { expect, it, vi } from 'vitest'
import type { TurnContextReceipt } from '@shared/turn-context'
import { installTestDom } from '../chat/test-dom'
import { TurnContext } from './TurnContext'

const read = vi.hoisted(() => vi.fn())
vi.mock('../../lib/bridge', () => ({ invoke: read }))

it('shows readable loading and history text, including file access limits', async () => {
  installTestDom()
  const { createRoot } = await import('react-dom/client')
  const host = document.createElement('div')
  document.body.appendChild(host)
  const view = createRoot(host)
  let release!: (result: { turns: TurnContextReceipt[] }) => void
  read.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
  try {
    await act(async () => view.render(<TurnContext scope={{ kind: 'chat', conversationId: 'chat' }} />))
    const details = host.querySelector('details')!
    await act(async () => {
      details.open = true
      details.dispatchEvent(new Event('toggle'))
    })
    expect(host.textContent).toContain('Checking local records…')
    await act(async () => release({ turns: [{
      id: 'turn', scopeId: 'chat', botId: 'b', engine: 'native', route: 'dm', createdAt: 1000,
      tools: [{ name: 'read', exposedAs: 'read', permission: 'ask', workspaceException: true }],
      sources: [{ kind: 'withheld', reason: 'verification-limit' }], omissions: []
    }] }))
    expect(host.textContent).toContain('Bot · Direct message')
    expect(host.textContent).toContain('read · ask · allowed inside the workspace')
    expect(host.textContent).toContain('Withheld · file or page verification limit reached.')
    expect(host.textContent).not.toMatch(/Â|â€|�/)
  } finally {
    await act(async () => view.unmount())
    document.body.removeChild(host)
  }
})
