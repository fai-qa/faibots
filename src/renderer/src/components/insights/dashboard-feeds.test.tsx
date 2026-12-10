import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installTestDom } from '../chat/test-dom'
import type { DashboardCard } from '@shared/dashboard'
import { DashboardPage } from './WorkspaceInsights'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, on: () => () => {}, errorMessage: (err: Error) => err.message }))
let root: Root, host: HTMLDivElement
beforeEach(async () => {
  installTestDom()
  mocks.invoke.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.parentNode?.removeChild(host) })

it('a notes-only dashboard reads the saved layout without querying activity, schedules or usage', async () => {
  const card: DashboardCard = { id: 'one', title: 'Brief', wide: false, content: { kind: 'note', text: 'A note.' }, updatedAt: 1 }
  mocks.invoke.mockImplementation(async (channel: string) => {
    if (channel === 'dashboard:list') return [card]
    throw new Error('Unexpected query: ' + channel)
  })
  await act(async () => root.render(<DashboardPage />))
  expect(mocks.invoke.mock.calls.map(([channel]) => channel)).toEqual(['dashboard:list'])
})
