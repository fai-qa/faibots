import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarketplaceRequest } from '@shared/marketplace'
import { installTestDom } from '../chat/test-dom'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), on: vi.fn(), openBot: vi.fn(), toast: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, on: mocks.on, errorMessage: (error: Error) => error.message }))
vi.mock('../../store/actions', () => ({ openBot: mocks.openBot }))
vi.mock('../../store/ui', async original => ({ ...await original<typeof import('../../store/ui')>(), toast: mocks.toast }))
import { MarketplaceImportHost } from './MarketplaceImportHost'
import { setDraft, useUi } from '../../store/ui'
import { useData } from '../../store/data'
import type { Conversation } from '@shared/domain'

function request(token = 'synthetic-token'): Extract<MarketplaceRequest, { kind: 'recipe' }> {
  return {
    token, kind: 'recipe', entry: { id: 'synthetic', name: 'Synthetic recipe', creator: 'fai', version: '1.0.0', sha256: '0'.repeat(64) },
    preview: {
      recipe: { format: 'faibots.bot-recipe', version: 1, profile: { name: 'Synthetic recipe', label: '', description: '', avatarColor: 'blue', avatarShape: 'egg' }, soul: 'Only test instructions.', skills: [], memory: [], mcpServers: [], connectorScope: 'selected', toolPermissions: {} },
      memory: { profile: 0, log: 0 }, connectors: [], permissions: [], warnings: []
    }
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
let root: Root | undefined
let host: HTMLDivElement
let pending: MarketplaceRequest | null
let changed: () => void
let off: ReturnType<typeof vi.fn>

beforeEach(async () => {
  const dom = installTestDom()
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const element = create(tag)
    if (tag === 'input') Object.defineProperty(element, 'type', { get: () => element.getAttribute('type') ?? '', set: value => element.setAttribute('type', value) })
    return element
  })
  mocks.invoke.mockReset(); mocks.on.mockReset(); mocks.openBot.mockReset(); mocks.toast.mockReset()
  pending = request(); off = vi.fn()
  mocks.on.mockImplementation((_channel, callback) => { changed = callback; return off })
  mocks.invoke.mockImplementation(async (channel: string) => {
    if (channel === 'marketplace:pending') return structuredClone(pending)
    if (channel === 'marketplace:dismiss') { pending = null; changed(); return }
    if (channel === 'marketplace:import') return { id: 'created', name: 'Synthetic bot', handle: 'synthetic' }
    throw new Error(`Unexpected channel ${channel}`)
  })
  host = document.createElement('div'); document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
})
afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  host.parentNode?.removeChild(host)
  vi.restoreAllMocks()
})
const render = () => act(async () => root!.render(<MarketplaceImportHost />))
function button(label: string) {
  const found = [...document.body.querySelectorAll('button')].find(element => element.textContent === label)
  expect(found, `button ${label}`).toBeDefined()
  return found!
}
const click = (label: string) => act(async () => button(label).dispatchEvent(new MouseEvent('click', { bubbles: true })))
const imports = () => mocks.invoke.mock.calls.filter(([channel]) => channel === 'marketplace:import')
const dismissals = () => mocks.invoke.mock.calls.filter(([channel]) => channel === 'marketplace:dismiss')

describe('global marketplace review', () => {
  it('returns only to the chat the user came from without changing or sharing its draft', async () => {
    const id = 'prior-chat'
    const draft = { text: 'Unshared work', attachmentPaths: ['draft.txt'] }
    useData.setState({ conversations: [{ id, botIds: ['coordinator'] } as Conversation] })
    useUi.setState({ route: { kind: 'marketplace' }, back: [{ kind: 'conversation', id }] })
    setDraft(id, draft)
    try {
      await render()
      await click('Create and return to chat')
      expect(useUi.getState().route).toEqual({ kind: 'conversation', id })
      expect(useUi.getState().drafts[id]).toEqual(draft)
      expect(useData.getState().conversations[0]!.botIds).toEqual(['coordinator'])
      expect(mocks.openBot).not.toHaveBeenCalled()
      expect(mocks.toast).toHaveBeenCalledWith('Type @synthetic to choose how this bot can help.')
      expect(JSON.stringify(mocks.invoke.mock.calls)).not.toMatch(/Unshared work|draft\.txt/)
    } finally {
      await act(async () => { useData.setState({ conversations: [] }); useUi.setState({ drafts: {}, route: { kind: 'home' }, forward: [], back: [] }) })
    }
  })
  it('subscribes before readiness, previews without creating, and retains choices on duplicate notifications', async () => {
    await render()
    expect(mocks.on.mock.invocationCallOrder[0]).toBeLessThan(mocks.invoke.mock.invocationCallOrder[0]!)
    expect(document.body.textContent).toContain('Review marketplace bot')
    expect(document.body.textContent).toContain('choose a model')
    expect(imports()).toEqual([])
    const memory = document.body.querySelector('input') as HTMLInputElement
    expect(memory.checked).toBe(false)
    await act(async () => { memory.checked = true; memory.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await act(async () => changed())
    expect((document.body.querySelector('input') as HTMLInputElement).checked).toBe(true)
    expect(imports()).toEqual([])
  })
  it('cancels and allows a new review without using an old token', async () => {
    await render()
    await click('Cancel')
    expect(dismissals()).toEqual([['marketplace:dismiss', { token: 'synthetic-token' }]])
    expect(document.body.textContent).not.toContain('Review marketplace bot')
    pending = request('retry-token')
    await act(async () => changed())
    await click('Create bot')
    expect(imports()).toEqual([['marketplace:import', { token: 'retry-token', options: { connectorNames: [] } }]])
    expect(mocks.openBot).toHaveBeenCalledWith('created')
  })
  it('guards repeated clicks while import is pending and acknowledges only after success', async () => {
    const result = deferred<{ id: string; name: string }>()
    const original = mocks.invoke.getMockImplementation()!
    mocks.invoke.mockImplementation((channel: string, args: unknown) => channel === 'marketplace:import' ? result.promise : original(channel, args))
    await render()
    await act(async () => {
      button('Create bot').dispatchEvent(new MouseEvent('click', { bubbles: true }))
      button('Create bot').dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(imports()).toHaveLength(1)
    expect(dismissals()).toEqual([])
    expect(button('Cancel').hasAttribute('disabled')).toBe(true)
    await act(async () => result.resolve({ id: 'created', name: 'Synthetic bot' }))
    expect(dismissals()).toHaveLength(1)
    expect(document.body.textContent).not.toContain('Review marketplace bot')
  })
  it('shows failure and keeps the same reviewed token available for an explicit retry', async () => {
    const original = mocks.invoke.getMockImplementation()!
    let fail = true
    mocks.invoke.mockImplementation((channel: string, args: unknown) => {
      if (channel === 'marketplace:import' && fail) { fail = false; return Promise.reject(new Error('Synthetic import failure')) }
      return original(channel, args)
    })
    await render()
    await click('Create bot')
    expect(document.body.textContent).toContain('Synthetic import failure')
    expect(dismissals()).toEqual([])
    await click('Create bot')
    expect(imports()).toHaveLength(2)
    expect(imports()[0]![1]).toEqual(imports()[1]![1])
    expect(dismissals()).toHaveLength(1)
  })
  it('ignores a stale pending response after a newer delivery and unsubscribes on unmount', async () => {
    const slow = deferred<MarketplaceRequest | null>()
    mocks.invoke.mockImplementationOnce(() => slow.promise)
    await render()
    pending = { token: 'bad-link', kind: 'error', message: 'This bot link does not match the bundled version.' }
    await act(async () => changed())
    await act(async () => slow.resolve(request()))
    expect(document.body.textContent).toContain('does not match the bundled version')
    expect(document.body.textContent).not.toContain('Review marketplace bot')
    await click('Close')
    expect(imports()).toEqual([])
    await act(async () => { root!.unmount(); root = undefined })
    expect(off).toHaveBeenCalledOnce()
  })
})
