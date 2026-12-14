import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot, ProviderConfig } from '@shared/domain'
import type { Meeting } from '@shared/meetings'
import { installTestDom } from '../chat/test-dom'
import { pruneMeetingDrafts } from '../../store/meeting-drafts'
import { setBots, setProjects } from '../../store/data'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), captureAudio: vi.fn(), confirm: vi.fn(), settings: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, on: () => () => {}, errorMessage: (error: Error) => error.message }))
vi.mock('../../store/ui', () => ({ confirmDialog: mocks.confirm, openSettings: mocks.settings }))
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
  Object.defineProperty(dom, 'oninput', { value: null, configurable: true })
  // Add select/checkbox properties to the existing lightweight React test DOM.
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const element = create(tag)
    if (tag === 'textarea') Object.defineProperty(element, 'defaultValue', {
      get: () => element.textContent, set: value => { element.textContent = value }
    })
    if (tag === 'select') Object.defineProperty(element, 'options', { get: () => element.querySelectorAll('option') })
    if (tag === 'input') Object.defineProperty(element, 'type', { get: () => element.getAttribute('type') ?? '', set: value => element.setAttribute('type', value) })
    return element
  })
  mocks.invoke.mockReset(); mocks.captureAudio.mockReset(); mocks.confirm.mockReset(); mocks.settings.mockReset()
  let id = 0
  mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:start' ? { id: `meeting-${++id}` } : [])
  mocks.captureAudio.mockResolvedValue({ stop: vi.fn(async () => {}) })
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
  await act(async () => root!.render(<MeetingsTab bot={bot} />))
  const consent = host.querySelector('[type="checkbox"]') as HTMLInputElement
  await act(async () => { consent.checked = true; consent.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
})
afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  setProjects([])
  pruneMeetingDrafts(() => false)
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

const direct: ProviderConfig = { id: 'local', kind: 'openai-compatible', label: 'Local summary', enabled: true,
  baseUrl: 'http://127.0.0.1:5000/private-route',
  hasApiKey: false, defaultModelId: 'summary-fixture', createdAt: 0, updatedAt: 0 }
const subscription: ProviderConfig = { ...direct, id: 'codex', kind: 'codex', label: 'Codex', defaultModelId: 'default' }
const saved: Meeting = { id: 'saved', botId: bot.id, title: 'Reviewed input', input: 'microphone', state: 'recorded',
  mimeType: 'audio/webm', createdAt: 0, updatedAt: 0, bytes: 3, chunks: 1, summary: '',
  transcripts: [{ revision: 1, text: 'Sam will send the agenda.', source: 'manual', createdAt: 0 }] }

async function select(label: string, value: string) {
  const element = [...host.querySelectorAll('select')].find(node => node.getAttribute('aria-label') === label) as HTMLSelectElement
  expect(element).toBeDefined()
  await act(async () => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })) })
}
async function summaryFixture(provider: ProviderConfig, configured: ProviderConfig[]) {
  mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:list' ? [saved] : channel === 'providers:list' ? configured : channel === 'meetings:summarize' ? saved : [])
  await act(async () => root!.render(<MeetingsTab key="summary" bot={{ ...bot, model: { providerId: provider.id, modelId: '' } }} />))
  await select('Saved recordings', saved.id)
}

describe('Meeting edits', () => {
  const first = { ...saved, id: 'editing', summary: 'Sam agreed.', reviewedRevision: 1 }
  const other = { ...first, id: 'other', summary: 'Omar agreed.' }
  const fields = () => [...host.querySelectorAll('textarea')]
  const write = async (index: number, value: string) => {
    const field = fields()[index]!
    await act(async () => { field.value = value; field.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(field.value).toBe(value)
  }
  async function open(key: string) {
    await act(async () => root!.render(<MeetingsTab key={key} bot={bot} />))
    await select('Saved recordings', first.id)
  }
  beforeEach(async () => {
    mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:list' ? [first, other] :
      channel === 'providers:list' ? [direct] : [])
    await open('initial')
  })
  it('keeps two edits with the right recording through switches and tab changes without accepting or sending either', async () => {
    await write(0, 'Sam will send it tomorrow.')
    await write(1, 'أرسل جدول الأعمال')
    await select('Saved recordings', other.id)
    expect(fields()[1]!.value).toBe(other.summary)
    await select('Saved recordings', first.id)
    expect(fields().map(e => e.value)).toEqual(['Sam will send it tomorrow.', 'أرسل جدول الأعمال'])
    await open('reopened')
    expect(fields().map(e => e.value)).toEqual(['Sam will send it tomorrow.', 'أرسل جدول الأعمال'])
    expect(host.textContent).toContain('Unsaved')
    expect(host.textContent).not.toContain('Save reviewed Page')
    expect(mocks.invoke.mock.calls.every(([channel]) => channel.endsWith(':list'))).toBe(true)
    mocks.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await click('Discard edits')
    expect(fields()[1]!.value).toBe('أرسل جدول الأعمال')
    await click('Discard edits')
    expect(fields().map(e => e.value)).toEqual([saved.transcripts[0]!.text, first.summary])
  })
  it('keeps both edits on cancellation and failure, then carries the summary forward for a fresh review', async () => {
    await write(0, 'A revised transcript')
    await write(1, 'A revised summary')
    mocks.confirm.mockResolvedValueOnce(false).mockResolvedValue(true)
    await click('Save transcript revision')
    expect(mocks.invoke.mock.calls.some(([name]) => name === 'meetings:transcript')).toBe(false)
    mocks.invoke.mockRejectedValueOnce(new Error('No space left'))
    await click('Save transcript revision')
    expect(host.textContent).toContain('No space left')
    expect(fields().map(e => e.value)).toEqual(['A revised transcript', 'A revised summary'])
    const revised = { ...saved, id: first.id, updatedAt: 1, transcripts: [...saved.transcripts,
      { ...saved.transcripts[0]!, text: 'A revised transcript', revision: 2 }] }
    mocks.invoke.mockImplementation(async (name: string) => name === 'meetings:transcript' ? revised :
      name === 'meetings:list' ? [revised] : name === 'meetings:review' ? { ...revised, summary: 'A revised summary', reviewedRevision: 2 } : [])
    await click('Save transcript revision')
    expect(mocks.confirm.mock.calls.at(-1)![0].body).toContain('clears the saved summary')
    expect(fields().map(e => e.value)).toEqual(['A revised transcript', 'A revised summary'])
    expect(host.textContent).not.toContain('Save reviewed Page')
    expect([...host.querySelectorAll('button')].find(node => node.textContent === 'Draft summary')!.hasAttribute('disabled')).toBe(true)
    await click('Accept reviewed summary')
    expect(mocks.invoke).toHaveBeenCalledWith('meetings:review', { id: first.id, version: 1, summary: 'A revised summary', revision: 2 })
  })
  it('preserves a changed saved review for comparison and clears local edits when the bot is deleted', async () => {
    await write(1, 'Unsaved original')
    mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:list' ? [{ ...first, summary: 'Replacement' }] : [])
    await open('after-replacement')
    expect(fields()[1]!.value).toBe('Unsaved original')
    expect(host.textContent).toContain('Replacement')
    expect([...host.querySelectorAll('button')].find(node => node.textContent === 'Accept reviewed summary')!.hasAttribute('disabled')).toBe(true)
    await click('Keep my edits')
    expect(fields()[1]!.value).toBe('Unsaved original')
    expect(host.textContent).not.toContain('Compare with saved notes')
    await act(async () => setBots([]))
    expect(fields()[1]!.value).toBe('Replacement')
    expect(host.textContent).not.toContain('Unsaved')
  })
  it('can reset the transcript without losing an edited summary, even for a space-only change', async () => {
    await write(0, first.transcripts[0]!.text + ' ')
    await write(1, 'Keep these edits')
    mocks.confirm.mockResolvedValueOnce(true)
    await click('Reset transcript edits')
    expect(fields().map(e => e.value)).toEqual([first.transcripts[0]!.text, 'Keep these edits'])
    expect([...host.querySelectorAll('button')].find(node => node.textContent === 'Accept reviewed summary')!.hasAttribute('disabled')).toBe(false)
  })
  it('can match providers with the same name and server to their references in Settings', async () => {
    const a = { ...direct, id: 'id-1a2a3a4a' }
    const b = { ...direct, id: 'id-5b6b7b8b', baseUrl: 'http://127.0.0.1:5000/other' }
    mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:list' ? [first] :
      channel === 'providers:list' ? [a, b] : [])
    await open('duplicate-account')
    await select('Summary provider', b.id)
    mocks.confirm.mockResolvedValue(false)
    await click('Draft summary')
    expect(host.textContent).toContain('1a2a3a4a')
    expect(mocks.confirm.mock.calls[0]![0].body).toContain('127.0.0.1:5000 · 5b6b7b8b')
    expect(host.textContent).not.toMatch(/private-route|\/other/)
  })
  it('disambiguates destinations in confirmation without exposing private endpoint details', async () => {
    const remote = { ...direct, id: 'remote', baseUrl: 'https://example.test/private-route?key=hidden' }
    mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:list' ? [first] :
      channel === 'providers:list' ? [direct, remote] : [])
    await open('changed')
    await select('Summary provider', remote.id)
    mocks.confirm.mockResolvedValue(false)
    await click('Draft summary')
    const body = mocks.confirm.mock.calls[0]![0].body
    expect(body).toContain('https://example.test')
    expect(body).toContain('revision 1')
    expect(body).toContain(first.title)
    expect(body).toContain('replace')
    expect(host.textContent + body).not.toMatch(/private-route|hidden/)
    expect(host.textContent).toContain('http://127.0.0.1:5000')
  })
})

describe('Meetings summary provider selection', () => {
  it('explains unsupported chat routes before submission and keeps manual summary and setup available', async () => {
    await summaryFixture(subscription, [subscription])
    const draft = [...host.querySelectorAll('button')].find(node => node.textContent === 'Draft summary')!
    expect(draft.hasAttribute('disabled')).toBe(true)
    expect(host.textContent).toContain('Codex works in chat')
    expect(host.textContent).toContain('write the summary below')
    expect(host.querySelectorAll('textarea').length).toBe(2)
    expect([...host.querySelectorAll('textarea')].every(node => !node.hasAttribute('disabled'))).toBe(true)
    await click('Models & providers')
    expect(mocks.settings).toHaveBeenCalledWith('providers')
    expect(mocks.invoke.mock.calls.some(([channel]) => channel === 'meetings:summarize')).toBe(false)
  })

  it('confirms the explicit direct provider, honors cancellation and sends that route without saving the bot', async () => {
    await summaryFixture(subscription, [subscription, direct])
    await select('Summary provider', direct.id)
    mocks.confirm.mockResolvedValueOnce(false)
    await click('Draft summary')
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining('Local summary · http://127.0.0.1:5000 using summary-fixture') }))
    expect(mocks.invoke.mock.calls.some(([channel]) => channel === 'meetings:summarize')).toBe(false)
    mocks.confirm.mockResolvedValueOnce(true)
    await click('Draft summary')
    expect(mocks.invoke).toHaveBeenCalledWith('meetings:summarize', { id: saved.id, version: saved.updatedAt, providerVersion: direct.updatedAt, model: { providerId: direct.id, modelId: 'summary-fixture' } })
    expect(mocks.invoke.mock.calls.some(([channel]) => channel === 'bots:update' || channel === 'providers:save')).toBe(false)
  })

  it('uses a ready direct chat model and visibly refuses disabled provider setup', async () => {
    await summaryFixture(direct, [direct])
    mocks.confirm.mockResolvedValue(true)
    await click('Draft summary')
    expect(mocks.invoke).toHaveBeenCalledWith('meetings:summarize', { id: saved.id, version: saved.updatedAt, providerVersion: direct.updatedAt, model: { providerId: direct.id, modelId: 'summary-fixture' } })
    const disabled = { ...direct, enabled: false }
    mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:list' ? [saved] : channel === 'providers:list' ? [disabled] : [])
    await act(async () => root!.render(<MeetingsTab key="disabled" bot={bot} />))
    await select('Saved recordings', saved.id)
    expect(host.textContent).toContain('Local summary is turned off')
    const draft = [...host.querySelectorAll('button')].find(node => node.textContent === 'Draft summary')!
    expect(draft.hasAttribute('disabled')).toBe(true)
  })
})

describe('Meeting destinations', () => {
  const a = { id: 'project-01152324', name: 'Quarterly', description: '', createdAt: 0, updatedAt: 0 }
  const b = { ...a, id: 'project-12341234' }
  const reviewed: Meeting = { ...saved, state: 'ready', reviewedRevision: 1, summary: 'Agreed' }
  const second: Meeting = { ...reviewed, id: 'second-recording', transcripts: [{ ...saved.transcripts[0]!, text: 'Private' }] }
  const save = () => [...host.querySelectorAll('button')].find(node => node.textContent === 'Save reviewed Page to project')
  const options = () => [...host.querySelectorAll('option')].map(o => o.textContent)
  async function fixture() {
    setProjects([a])
    mocks.invoke.mockImplementation(async (channel: string) => channel === 'meetings:list' ? [reviewed, second] :
      channel === 'projects:list' ? [a] : channel === 'meetings:save-project' ? { pageId: 'saved' } : [])
    await act(async () => root!.render(<MeetingsTab key="destinations" bot={bot} />))
    await select('Saved recordings', reviewed.id)
  }
  it('requires a new choice when switching between two reviewed recordings with the same title and revision', async () => {
    await fixture()
    await select('Destination project', a.id)
    expect(save()?.hasAttribute('disabled')).toBe(false)
    await select('Saved recordings', second.id)
    expect(save()?.hasAttribute('disabled')).toBe(true)
    await select('Saved recordings', reviewed.id)
    expect(save()?.hasAttribute('disabled')).toBe(true)
    expect(mocks.invoke.mock.calls.some(([channel]) => channel === 'meetings:save-project')).toBe(false)
  })
  it('shows duplicate names, follows live projects and sends only the exact review to the chosen destination', async () => {
    await fixture()
    await act(async () => setProjects([a, b]))
    expect(options()).toEqual(expect.arrayContaining(['Quarterly · 01152324', 'Quarterly · 12341234']))
    await select('Destination project', a.id)
    await act(async () => setProjects([b]))
    expect(save()?.hasAttribute('disabled')).toBe(true)
    await act(async () => setProjects([a, b]))
    expect(save()?.hasAttribute('disabled')).toBe(true)
    await select('Destination project', b.id)
    expect(host.textContent).toContain('full transcript')
    await click('Save reviewed Page to project')
    expect(mocks.invoke).toHaveBeenCalledWith('meetings:save-project', {
      id: reviewed.id, projectId: b.id, projectName: b.name, revision: 1, summary: reviewed.summary
    })
    expect(host.textContent).toContain('Saved')
  })
})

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
    const consent = host.querySelector('[type="checkbox"]') as HTMLInputElement
    expect(consent.checked).toBe(false)
    expect([...host.querySelectorAll('button')].find(node => node.textContent === 'Start recording')?.hasAttribute('disabled')).toBe(true)
    await act(async () => { consent.checked = true; consent.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await click('Start recording')
    const newSignal = mocks.captureAudio.mock.calls[1]![3] as AbortSignal
    await act(async () => oldInterrupted())
    expect(newSignal.aborted).toBe(false)
    expect(host.textContent).toContain('Recording audio…')
    expect(stopped()).toHaveLength(1)
    await click('Stop recording')
    expect(stopped()).toEqual([{ id: 'meeting-1', interrupted: true }, { id: 'meeting-2', interrupted: false }])
    expect(consent.checked).toBe(false)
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
