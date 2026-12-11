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

it('refreshes linked CSVs once a minute while visible, skips focus events and coalesces overlapping clicks', async () => {
  vi.useFakeTimers()
  const card: DashboardCard = {
    id: 'weekly', title: 'Weekly deliveries', wide: false, updatedAt: 10,
    linkedSource: { filename: 'weekly.csv', lastSuccessfulAt: 10, lastAttemptAt: 10 },
    content: { kind: 'chart', points: [{ label: 'Monday', value: 5 }] }
  }
  let visible = false
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visible ? 'visible' : 'hidden' })
  let finish!: (result: { status: string }) => void
  const pending = new Promise<{ status: string }>(resolve => { finish = resolve })
  mocks.invoke.mockImplementation(async (channel: string) => {
    if (channel === 'dashboard:list') return [card]
    if (channel === 'dashboard:refresh-linked') return pending
    throw Error('Unexpected call: ' + channel)
  })
  const sourceCalls = () => mocks.invoke.mock.calls.filter(([channel]) => channel === 'dashboard:refresh-linked')
  try {
    await act(async () => root.render(<DashboardPage />))
    expect(host.textContent).toContain('Linked CSV')
    expect(host.textContent).toContain('weekly.csv')
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(sourceCalls()).toHaveLength(0)
    visible = true
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(sourceCalls()).toHaveLength(0)
    await act(async () => { await vi.advanceTimersByTimeAsync(59_500) })
    expect(sourceCalls()).toEqual([['dashboard:refresh-linked', { id: 'weekly', updatedAt: 10 }]])
    await act(async () => {
      host.querySelector('[aria-label="Refresh dashboard"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(sourceCalls()).toHaveLength(1)
    card.linkedSource!.error = 'The column Delivered is missing.'
    await act(async () => { finish({ status: 'failed' }) })
    expect(host.textContent).toContain('The column Delivered is missing.')
    expect(host.textContent).toContain('Retry source')
  } finally {
    vi.useRealTimers()
  }
})

it('refresh reads current schedules and preserves a saved KPI', async () => {
  const cards: DashboardCard[] = [
    { id: 'book', title: 'Next run', wide: false, updatedAt: 1, content: { kind: 'live', feed: 'schedule' } },
    { id: 'kpi', title: 'Deliveries', wide: false, updatedAt: 1, content: { kind: 'number', value: 98, unit: '%' } }
  ]
  let routine = 'Monday review'
  mocks.invoke.mockImplementation(async (channel: string) => {
    if (channel === 'dashboard:list') return cards
    if (channel === 'routines:list') return [{ id: 'weekly', name: routine, enabled: true, nextRunAt: 1_800_000_000_000 }]
    throw new Error('Unexpected query: ' + channel)
  })
  await act(async () => root.render(<DashboardPage />))
  expect(host.querySelector('[aria-label="Next run"]')?.textContent).toContain(routine)
  const readKpi = () => host.querySelector('[aria-label="Deliveries"]')?.textContent
  expect(readKpi()).toContain('Saved snapshot')
  expect(readKpi()).toContain('98%')
  routine = 'Friday review'
  mocks.invoke.mockClear()
  await act(async () => {
    host.querySelector('[aria-label="Refresh dashboard"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  expect(mocks.invoke.mock.calls.map(([channel]) => channel).sort()).toEqual(['dashboard:list', 'routines:list'])
  expect(host.querySelector('[aria-label="Next run"]')?.textContent).toContain(routine)
  expect(readKpi()).toContain('98%')
})
