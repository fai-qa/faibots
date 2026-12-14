import { act, useState } from 'react'
import { expect, it, vi } from 'vitest'
import { installTestDom } from '../chat/test-dom'
import type { DashboardCard } from '@shared/dashboard'
import type { WorkBrief } from '@shared/work-brief'
import { DashboardCardGrid } from './DashboardCardGrid'
import { DashboardTaskBoard } from './DashboardTaskBoard'

const invoke = vi.hoisted(() => vi.fn<(channel: string, params: unknown) => Promise<unknown>>())
vi.mock('../../lib/bridge', () => ({ invoke, on: () => () => {}, errorMessage: String }))

async function renderTest(view: React.ReactNode, run: (host: HTMLElement) => Promise<void>) {
  installTestDom()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = (await import('react-dom/client')).createRoot(host)
  try { await act(async () => root.render(view)); await run(host) }
  finally { await act(async () => root.unmount()); host.parentNode?.removeChild(host) }
}
const control = (label: string) => {
  const el = [...document.body.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === label || button.textContent === label)
  expect(el, label).toBeDefined()
  return el!
}
async function click(label: string) { await act(async () => { control(label).dispatchEvent(new MouseEvent('click', { bubbles: true })) }) }
async function press(label: string, key: string) {
  await act(async () => { control(label).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })) })
}

it('previews keyboard placement, cancels without writing, saves a multi-card move and undoes exactly that move', async () => {
  let order = ['A', 'B', 'C', 'D']
  invoke.mockReset().mockImplementation(async (_channel, input) => { order = (input as { after: string[] }).after })
  function Grid() {
    const [ids, setIds] = useState(order)
    const cards: DashboardCard[] = ids.map(id => ({ id, title: id, updatedAt: 0, wide: false, content: { kind: 'note', text: id } }))
    return <DashboardCardGrid cards={cards} edit={false} changing={false} body={card => card.title}
      reload={() => setIds(order)} editControls={() => null} />
  }
  await renderTest(<Grid />, async host => {
    await click('Move A')
    await press('Move A', 'End')
    expect(host.textContent).toContain('Position 4 of 4')
    await press('Move A', 'Escape')
    expect(invoke).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Move cancelled')
    await click('Move A')
    await press('Move A', 'ArrowRight')
    await press('Move A', 'ArrowRight')
    await click('Move A')
    expect(invoke).toHaveBeenCalledExactlyOnceWith('dashboard:reorder', { before: ['A','B','C','D'], after: ['B','C','A','D'] })
    expect([...host.querySelectorAll('article')].map(el => el.getAttribute('aria-label'))).toEqual(['B','C','A','D'])
    await click('Undo move')
    expect(invoke).toHaveBeenLastCalledWith('dashboard:reorder', { before: ['B','C','A','D'], after: ['A','B','C','D'] })
    expect(host.textContent).toContain('Previous card positions restored.')
  })
})

it('invalidates undo when another change replaces the saved layout, even if that order returns', async () => {
  let order = ['A', 'B', 'C']
  let refresh: () => void
  invoke.mockReset().mockImplementation(async (_channel, move) => { order = (move as { after: string[] }).after })
  function Grid() {
    const [ids, setIds] = useState(order)
    refresh = () => setIds(order)
    const cards: DashboardCard[] = ids.map(id => ({ id, title: id, updatedAt: 0, wide: false, content: { kind: 'note', text: id } }))
    return <DashboardCardGrid cards={cards} edit changing={false} body={() => null} reload={refresh} editControls={() => null} />
  }
  await renderTest(<Grid />, async host => {
    await click('Move A later')
    expect(host.textContent).toContain('Undo move')
    const savedOrder = order
    order = ['C', 'B', 'A']
    await act(async () => refresh())
    expect(host.textContent).not.toContain('Undo move')
    order = savedOrder
    await act(async () => refresh())
    expect(host.textContent).not.toContain('Undo move')
    expect(invoke).toHaveBeenCalledTimes(1)
  })
})

it('releases a cancelled press without announcing that a card moved', async () => {
  const cards: DashboardCard[] = ['A','B'].map(id => ({ id, title: id, updatedAt: 0, wide: false, content: { kind: 'note', text: id } }))
  invoke.mockReset()
  await renderTest(<DashboardCardGrid cards={cards} edit={false} changing={false} body={() => null} reload={() => {}} editControls={() => null} />, async host => {
    const handle = control('Move A')
    handle.setPointerCapture = vi.fn()
    handle.releasePointerCapture = vi.fn()
    handle.hasPointerCapture = () => true
    const dispatch = (type: string, pointerId: number) => handle.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true }), { pointerId, isPrimary: true }))
    await act(async () => { dispatch('pointerdown', 7); dispatch('pointercancel', 8) })
    expect(handle.releasePointerCapture).not.toHaveBeenCalled()
    await act(async () => { dispatch('pointercancel', 7) })
    expect(handle.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7)
    expect(host.textContent).not.toContain('Move cancelled.')
    expect(invoke).not.toHaveBeenCalled()
  })
})

it('groups actual brief states, remembers an individual card filter and sends the existing revision-bound review action', async () => {
  const samples = ['needs_input','review','waiting','active','accepted','cancelled'] as const
  const briefs: WorkBrief[] = samples.map((state, i) => ({
    id: 'brief-' + state, conversationId: 'fai-dm', userEntryId: 'entry-' + i, objective: 'Job ' + state, deliverable: 'One paragraph',
    checks: 'Review the source', state, revision: 4, lastInstruction: '', question: '', choices: [], partial: false, result: 'Review this result.',
    evidenceIds: [], exclusions: '', stopWhen: '', assignmentLimit: 2, updatedAt: 42
  }))
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key), setItem: (key: string, value: string) => store.set(key, value) })
  invoke.mockReset().mockResolvedValue({ state: 'accepted' })
  try {
    await renderTest(<DashboardTaskBoard cardId="one" briefs={briefs} primaryId="fai" />, async host => {
      await click('Needs you, 2')
      expect(host.textContent).toContain('Job review')
      expect(host.textContent).not.toContain('Job waiting')
      await click('In progress, 2')
      expect(host.textContent).toContain('Job waiting')
      await click('Closed, 2')
      expect(host.textContent).toContain('Job cancelled')
    })
    await renderTest(<DashboardTaskBoard cardId="one" briefs={briefs} />, async host => {
      expect(host.textContent).toContain('Job accepted')
      expect(host.textContent).not.toContain('Job review')
      await click('Needs you, 2')
      const row = [...host.querySelectorAll('button')].find(button => button.textContent?.startsWith('Job review'))!
      await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
      await click('Accept result')
      expect(invoke).toHaveBeenCalledWith('work:decide', { id: 'brief-review', conversationId: 'fai-dm', revision: 4, decision: 'accept', note: '' })
    })
    const partial = { ...briefs[1]!, partial: true, evidenceIds: ['one', 'one', 'two'],
      assignments: { total: 3, answered: 1, failed: 1 } }
    await renderTest(<DashboardTaskBoard cardId="partial" briefs={[partial]} />, async host => {
      expect(host.textContent).toContain('Ready for review · Partial result')
      const row = [...host.querySelectorAll('button')].find(button => button.textContent?.startsWith('Job review'))!
      await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
      const detail = () => document.body.querySelector('[role="dialog"]')?.textContent
      expect(detail()).toContain('Planned checks')
      expect(detail()).toContain('2 other chat items linked')
      expect(detail()).toContain('1 of 3 specialist assignments answered · 1 failed · 1 unresolved')
      invoke.mockResolvedValueOnce({ status: 'unavailable' })
      await click('Check inputs')
      expect(detail()).toContain('An input is missing')
      invoke.mockResolvedValueOnce({ ...partial, inputWarning: 'unavailable' })
      await click('Accept partial result')
      expect(detail()).toContain('Accepting here records your decision')
      await click('Accept partial result anyway')
      expect(invoke).toHaveBeenLastCalledWith('work:decide', {
        id: 'brief-review', conversationId: 'fai-dm', revision: 4, decision: 'accept', note: '', acknowledgedInputWarning: 'unavailable'
      })
    })
    await renderTest(<DashboardTaskBoard cardId="closed" briefs={[{...partial, state: 'accepted'}]} />, async host => {
      expect(host.textContent).toContain('Accepted · Partial result')
    })
    await renderTest(<DashboardTaskBoard cardId="another" briefs={[]} />, async host => {
      expect(host.textContent).toContain('Ask fai to manage a task')
      expect(control('Show all (0)').getAttribute('aria-pressed')).toBe('true')
    })
  } finally { vi.unstubAllGlobals() }
})
