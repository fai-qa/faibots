import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '@shared/domain'
import { installTestDom } from '../chat/test-dom'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), captureAudio: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, on: () => () => {}, errorMessage: (error: Error) => error.message }))
vi.mock('../../store/ui', () => ({ confirmDialog: vi.fn() }))
vi.mock('./capture', () => ({ captureAudio: mocks.captureAudio }))
import { MeetingsTab } from './MeetingsTab'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const bot: Bot = { id: 'bot', name: 'Recorder', handle: 'recorder', label: '', description: '', soul: '',
  avatar: { shape: 'egg', color: 'blue' }, model: { providerId: 'local', modelId: 'model' }, isPrimary: false,
  toolPermissions: {}, mcpServerIds: [], skillIds: [], notify: false, dailyRunLimit: 0, pinned: false, hidden: false, createdAt: 0, updatedAt: 0 }
let root: Root | undefined
let host: HTMLDivElement

beforeEach(async () => {
  const dom = installTestDom()
  // Add select/checkbox properties to the existing lightweight React test DOM.
  const create = dom.createElement.bind(dom)
  const factory = vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const element = create(tag)
    if (tag === 'select') Object.defineProperty(element, 'options', { get: () => element.querySelectorAll('option') })
    if (tag === 'input') Object.defineProperty(element, 'type', { get: () => element.getAttribute('type') ?? '', set: value => element.setAttribute('type', value) })
    return element
  })
  mocks.invoke.mockReset(); mocks.captureAudio.mockReset()
  let id = 0
  mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:start' ? { id: `meeting-${++id}` } : [])
  mocks.captureAudio.mockResolvedValue({ stop: vi.fn(async () => {}) })
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
  await act(async () => root!.render(<MeetingsTab bot={bot} />))
  factory.mockRestore()
  // Subsequent renders reuse the initial select elements.
  const consent = host.querySelector('[type="checkbox"]') as HTMLInputElement
  await act(async () => { consent.checked = true; consent.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
})
afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  host.parentNode?.removeChild(host)
  vi.restoreAllMocks()
})
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(node => node.textContent === label)
  expect(button, `button ${label}`).toBeDefined()
  expect(button?.hasAttribute('disabled')).toBe(false)
  await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
const stopped = () => mocks.invoke.mock.calls.filter(([channel]) => channel === 'meetings:stop').map(([, payload]) => payload)

describe('Meetings pane capture ownership', () => {
  it('finalizes once without opening hardware when unmounted before backend startup resolves', async () => {
    const start = deferred<{ id: string }>()
    mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:start' ? start.promise : [])
    await click('Start recording')
    await act(async () => { root!.unmount(); root = undefined })
    await act(async () => { start.resolve({ id: 'late-record' }) })
    expect(mocks.captureAudio).not.toHaveBeenCalled()
    expect(stopped()).toEqual([{ id: 'late-record', interrupted: true }])
  })

  it('cancels pending capture and ignores its late interruption after a newer capture starts', async () => {
    const pending = deferred<{ stop: () => Promise<void> }>()
    let oldInterrupted!: () => void
    let oldSignal!: AbortSignal
    mocks.captureAudio.mockImplementationOnce((_input, _append, interrupted: () => void, signal: AbortSignal) => {
      oldInterrupted = interrupted; oldSignal = signal
      signal.addEventListener('abort', () => pending.reject(new DOMException('Cancelled', 'AbortError')), { once: true })
      return pending.promise
    })
    await click('Start recording')
    await click('Cancel recording')
    expect(oldSignal.aborted).toBe(true)
    expect(stopped()).toEqual([{ id: 'meeting-1', interrupted: true }])
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await click('Start recording')
    const newSignal = mocks.captureAudio.mock.calls[1]![3] as AbortSignal
    await act(async () => oldInterrupted())
    expect(newSignal.aborted).toBe(false)
    expect(host.textContent).toContain('Recording audio…')
    expect(stopped()).toHaveLength(1)
    await click('Stop recording')
    expect(stopped()).toEqual([{ id: 'meeting-1', interrupted: true }, { id: 'meeting-2', interrupted: false }])
  })

  it('waits for the recorder to drain and shares finalization between unmount and interruption', async () => {
    const draining = deferred<void>(), stop = vi.fn(() => draining.promise)
    mocks.captureAudio.mockResolvedValue({ stop })
    await click('Start recording')
    const interrupted = mocks.captureAudio.mock.calls[0]![2] as () => void
    const signal = mocks.captureAudio.mock.calls[0]![3] as AbortSignal
    await act(async () => { root!.unmount(); root = undefined; interrupted() })
    expect(signal.aborted).toBe(true)
    expect(stop).toHaveBeenCalledOnce()
    expect(stopped()).toEqual([])
    await act(async () => draining.resolve())
    expect(stopped()).toEqual([{ id: 'meeting-1', interrupted: true }])
    expect(stop).toHaveBeenCalledOnce()
  })

  it('finalizes a failed startup exactly once and leaves a visible error', async () => {
    mocks.captureAudio.mockRejectedValue(new Error('Microphone permission denied'))
    await click('Start recording')
    expect(stopped()).toEqual([{ id: 'meeting-1', interrupted: true }])
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Microphone permission denied')
    expect(host.textContent).not.toContain('Waiting for recording permission')
  })
})
