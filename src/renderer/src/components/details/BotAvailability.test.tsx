import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot, Conversation } from '@shared/domain'
import { setBots, useData } from '../../store/data'
import { useUi } from '../../store/ui'
import { installTestDom } from '../chat/test-dom'
import { Sidebar } from '../sidebar/Sidebar'
import { ProfileTab } from './ProfileTab'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('../../lib/bridge', () => ({ invoke, isMockBridge: () => false, errorMessage: String }))

const writer: Bot = {
  id: 'id1', name: 'Writer', handle: 'copy', label: 'Stories', description: '', soul: '',
  avatar: { shape: 'blob', color: 'blue' }, model: { providerId: '', modelId: '' }, isPrimary: false,
  toolPermissions: {}, mcpServerIds: [], skillIds: [], notify: true, dailyRunLimit: 0,
  pinned: true, hidden: false, createdAt: 1, updatedAt: 1
}
const main: Bot = { ...writer, id: 'id2', name: 'fai', handle: 'fai', isPrimary: true }
const dm = { id: 'history', title: 'Existing chat', kind: 'dm', botIds: [writer.id] } as Conversation
let root: Root
let host: HTMLElement

beforeEach(async () => {
  const dom = installTestDom()
  Object.assign(window, { innerWidth: 1024, innerHeight: 720 })
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const el = create(tag)
    Object.assign(el, { offsetWidth: 200, offsetHeight: 240,
      getBoundingClientRect: () => ({ width: 30, left: 5, top: 5, bottom: 35, right: 35 }) })
    return el
  })
  setBots([main, writer])
  useData.setState({ conversations: [dm] })
  useUi.setState({ route: { kind: 'home' }, confirm: null, compactSidebar: false, toasts: [] })
  invoke.mockReset().mockImplementation(async (channel: string, req: { id: string; patch: Partial<Bot> }) => {
    if (channel !== 'bots:update') throw new Error('Unexpected call')
    const updated = { ...useData.getState().botMap.get(req.id), ...req.patch }
    if (updated.availability === 'active') delete updated.availability
    return updated
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.parentNode?.removeChild(host)
  vi.restoreAllMocks()
})

function button(label: string) {
  return [...document.body.querySelectorAll('button')].find(el => el.getAttribute('aria-label') === label || el.textContent === label)
}

async function click(label: string) {
  const target = button(label)
  expect(target, label).toBeDefined()
  await act(async () => { target!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

async function confirm(ok: boolean) {
  expect(useUi.getState().confirm).toBeTruthy()
  await act(async () => useUi.getState().confirm!.resolve(ok))
}

it('explains the impact before pausing or resuming and never offers those actions for fai', async () => {
  await act(async () => root.render(<ProfileTab bot={writer} />))
  expect(host.textContent).toContain('Hiding this bot only changes the sidebar')
  expect(button('Archive bot')).toBeDefined()
  expect(button('Delete Bot')).toBeDefined()
  await click('Pause bot')
  expect(useUi.getState().confirm?.body).toContain('Work already sent may finish')
  await confirm(false)
  expect(invoke).not.toHaveBeenCalled()
  await click('Pause bot')
  await confirm(true)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('bots:update', { id: writer.id, patch: { availability: 'paused' } })
  await act(async () => root.render(<ProfileTab bot={useData.getState().botMap.get(writer.id)!} />))
  await click('Resume bot')
  expect(useUi.getState().confirm?.body).toContain('enabled routines')
  await confirm(true)
  expect(invoke).toHaveBeenLastCalledWith('bots:update', { id: writer.id, patch: { availability: 'active' } })
  await act(async () => root.render(<Sidebar />))
  await click('More actions for fai')
  for (const label of ['Pause bot', 'Archive bot', 'Delete Bot']) expect(button(label)).toBeUndefined()
})

it.each([false, true])('keeps archived history and restore controls accessible, compact=%s', async compact => {
  setBots([main, { ...writer, availability: 'paused', hidden: true }])
  useUi.setState({ compactSidebar: compact })
  await act(async () => root.render(<Sidebar />))
  await click('Hidden Bots (1)')
  const open = compact ? 'Writer' : 'Open Writer'
  expect(button(open + ', Paused')).toBeDefined()
  expect(button('More actions for Writer')?.getAttribute('aria-haspopup')).toBe('menu')
  await click('More actions for Writer')
  expect(button('Show in sidebar')).toBeDefined()
  expect(button('Resume bot')).toBeDefined()
  await click('Archive bot')
  expect(useUi.getState().confirm?.body).toContain('still read its chats')
  await confirm(true)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('bots:update', { id: writer.id, patch: { availability: 'archived' } })
  expect(button('Hidden Bots (1)')).toBeUndefined()
  expect(button('Archived bots (1)')?.getAttribute('aria-expanded')).toBe('false')
  await click('Archived bots (1)')
  await click(open + ', Archived')
  expect(useUi.getState().route).toEqual({ kind: 'conversation', id: dm.id })
  await click('More actions for Writer')
  expect(button('Show in sidebar')).toBeUndefined()
  await click('Delete Bot')
  expect(useUi.getState().confirm).toMatchObject({ danger: true, confirmLabel: 'Delete Bot' })
  expect(useUi.getState().confirm?.body).toContain('permanently deletes @copy')
  expect(useUi.getState().confirm?.body).toContain('recordings, transcripts, summaries and unsaved edits')
  expect(useUi.getState().confirm?.body).toContain('Project copies and workspace files stay')
  await confirm(false)
  expect(invoke).toHaveBeenCalledOnce()
  await click('More actions for Writer')
  await click('Restore bot')
  expect(useUi.getState().confirm?.body).toContain('stay in Hidden Bots')
  await confirm(true)
  expect(invoke).toHaveBeenLastCalledWith('bots:update', { id: writer.id, patch: { availability: 'active' } })
  expect(useData.getState().botMap.get(writer.id)).toMatchObject({ hidden: true, pinned: true })
  expect(button('Archived bots (1)')).toBeUndefined()
  expect(button('Hidden Bots (1)')).toBeDefined()
})

it('abandons confirmation if the recipient changed while the dialog was open', async () => {
  await act(async () => root.render(<Sidebar />))
  await click('More actions for Writer')
  await click('Archive bot')
  await act(async () => setBots([main, { ...writer, handle: 'newhandle' }]))
  await confirm(true)
  expect(invoke).not.toHaveBeenCalled()
  expect(useUi.getState().toasts.at(-1)?.message).toContain('bot changed')
})
