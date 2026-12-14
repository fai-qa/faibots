import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '@shared/domain'
import { setBots, useData } from '../../store/data'
import { useUi } from '../../store/ui'
import { NewChatView } from './NewChatView'
import { installTestDom } from './test-dom'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('../../lib/bridge', () => ({ invoke, errorMessage: String }))
const reader = {
  id: '1', name: 'Reader', handle: 'reader', avatar: { shape: 'blob', color: 'blue' },
  label: 'Read', model: { providerId: '', modelId: '' }, hidden: false
} as Bot
const writer: Bot = { ...reader, hidden: true, id: '2', name: 'Writer', handle: 'copy' }
const paused: Bot = { ...reader, id: '3', name: 'Researcher', handle: 'research', availability: 'paused' }
const archived: Bot = { ...reader, id: '4', name: 'Analyst', handle: 'analysis', availability: 'archived' }
const draft = { text: 'Please check this together', attachmentPaths: ['notes.md'] }

let root: Root
let host: HTMLElement

beforeEach(async () => {
  const dom = installTestDom()
  Object.defineProperty(dom, 'oninput', { value: null, configurable: true })
  Object.assign(window, { innerHeight: 720, innerWidth: 1024 })
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const el = create(tag)
    if (tag === 'input') Object.defineProperty(el, 'type', { get: () => el.getAttribute('type') ?? 'text', set: value => el.setAttribute('type', value) })
    return el
  })
  setBots([reader, writer, paused, archived])
  useData.setState({ conversations: [] })
  useUi.setState({ route: { kind: 'new-chat' }, drafts: { 'new-chat': draft }, newChatTarget: undefined })
  invoke.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
  await act(async () => root.render(<NewChatView />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.parentNode?.removeChild(host)
  vi.restoreAllMocks()
})

function button(label: string) {
  return [...host.querySelectorAll('button')].find(el =>
    el.getAttribute('aria-label') === label || el.textContent === label ||
      (el.getAttribute('role') === 'option' && el.textContent?.startsWith(label)))
}

async function click(label: string) {
  const target = button(label)
  expect(target, label).toBeDefined()
  await act(async () => { target!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

it('offers hidden active bots and explains exact unavailable matches without creating a duplicate', async () => {
  expect(button('Reader')).toBeDefined()
  expect(button('Writer')).toBeDefined()
  expect(button('Researcher')).toBeUndefined()
  expect(button('Analyst')).toBeUndefined()
  const input = host.querySelector<HTMLInputElement>('[aria-label="Start a chat with"]')!
  for (const [query, status] of [['Researcher', 'paused'], ['@analysis', 'archived']] as const) {
    await act(async () => {
      input.value = query
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host.querySelector('[role="status"]')?.textContent).toContain(status)
    expect(host.querySelector('[role="option"]')).toBeNull()
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(invoke).not.toHaveBeenCalled()
  }
  await act(async () => {
    setBots([paused, { ...reader, name: 'Researcher Assistant' }])
    input.value = paused.name
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(button('Researcher Assistant')?.getAttribute('aria-selected')).toBe('false')
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  expect(button('Remove Researcher Assistant')).toBeUndefined()
})

it('blocks a changed group without silently dropping a recipient or clearing the draft', async () => {
  await click('Writer')
  await click('Reader')
  expect(button('Create group chat')?.hasAttribute('disabled')).toBe(false)
  await act(async () => setBots([reader, { ...writer, availability: 'paused' }]))
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Writer is paused')
  expect(button('Create group chat')?.hasAttribute('disabled')).toBe(true)
  expect(button('Send message')?.hasAttribute('disabled')).toBe(true)
  await act(async () => setBots([reader]))
  expect(button('Open chat')).toBeUndefined()
  expect(button('Create group chat')?.hasAttribute('disabled')).toBe(true)
  expect(invoke).not.toHaveBeenCalled()
  await click('Remove deleted bot')
  expect(button('Open chat')).toBeDefined()
  expect(useUi.getState().drafts['new-chat']).toEqual(draft)
})

it('keeps the group and rechecks its IDs after returning from another module', async () => {
  await click('Writer')
  await click('Reader')
  const name = host.querySelector<HTMLInputElement>('input[placeholder="Writer, Reader"]') ??
    [...host.querySelectorAll<HTMLInputElement>('input')].find(el => el.placeholder !== 'Add another bot' && !el.getAttribute('aria-label'))
  expect(name).toBeDefined()
  await act(async () => {
    name!.value = 'Stock report'
    name!.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => root.render(null))
  await act(async () => setBots([reader, { ...writer, availability: 'paused' }]))
  await act(async () => root.render(<NewChatView />))
  expect(useUi.getState().newChatTarget).toEqual({ name: 'Stock report', ids: [writer.id, reader.id] })
  expect(button('Remove Reader')).toBeDefined()
  expect(button('Remove Writer')).toBeDefined()
  expect(button('Send message')?.hasAttribute('disabled')).toBe(true)
  expect(useUi.getState().drafts['new-chat']).toEqual(draft)
})

it('restores the full draft if a recipient is archived while the chat is opening', async () => {
  await click('Writer')
  await click('Reader')
  let finish!: () => void
  invoke.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ id: 'team', kind: 'group', botIds: [writer.id, reader.id] })
  }))
  await click('Send message')
  expect(invoke).toHaveBeenCalledExactlyOnceWith('conv:create-group', expect.objectContaining({ botIds: [writer.id, reader.id] }))
  expect(useUi.getState().drafts['new-chat']).toBeUndefined()
  await act(async () => {
    setBots([reader, { ...writer, availability: 'archived' }])
    finish()
  })
  expect(useUi.getState().drafts['new-chat']).toEqual(draft)
  expect(useUi.getState().route).toEqual({ kind: 'new-chat' })
  expect(invoke).toHaveBeenCalledOnce()
})
