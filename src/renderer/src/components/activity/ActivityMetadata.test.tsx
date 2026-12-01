import { act, type ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityRecord } from '@shared/activity'
import type { TaskMetadata, TaskTag } from '@shared/task-metadata'
import { installTestDom } from '../chat/test-dom'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), onSaved: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: (error: Error) => error.message }))
vi.mock('../../store/ui', () => ({ confirmDialog: vi.fn() }))
vi.mock('../ui/Dialog', () => ({ Dialog: ({ children }: { children: ReactNode }) => <div>{children}</div> }))
import { ActivityMetadataEditor } from './ActivityMetadata'

let root: Root, host: HTMLDivElement
const row: ActivityRecord = { key: 'action:fixture', id: 'fixture', kind: 'action', botId: 'bot', title: 'Fixture', summary: '', state: 'completed', status: 'completed', updatedAt: 0 }
const first: TaskTag = { id: 'first', name: 'First', color: 'blue' }, second: TaskTag = { id: 'second', name: 'Second', color: 'green' }
const metadata: TaskMetadata = { key: row.key, tags: [], pullRequests: [{ id: 'pr', url: 'https://example.com/pull/7', title: 'An unfinished reference', status: 'draft' }] }
beforeEach(async () => {
  const dom = installTestDom(), create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const element = create(tag)
    if (tag === 'select') Object.defineProperty(element, 'options', { get: () => element.querySelectorAll('option') })
    if (tag === 'input') Object.defineProperty(element, 'type', { get: () => element.getAttribute('type') ?? 'text', set: value => element.setAttribute('type', value) })
    return element
  })
  mocks.invoke.mockReset(); mocks.onSaved.mockReset()
  host = document.createElement('div'); document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client'); root = createRoot(host)
  await act(async () => root.render(<ActivityMetadataEditor row={row} botId="bot" metadata={metadata} tags={[first, second]} onSaved={mocks.onSaved} onClose={() => {}} />))
})
afterEach(async () => { await act(async () => root.unmount()); host.parentNode?.removeChild(host); vi.restoreAllMocks() })
async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(node => node.textContent === label)
  expect(button).toBeDefined()
  await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
async function toggleFirst() {
  const checkbox = host.querySelector('[type="checkbox"]') as HTMLInputElement
  await act(async () => { checkbox.checked = true; checkbox.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

describe('activity tag editing', () => {
  it('sends only tag intent and accepts additional tags returned from another editor', async () => {
    const saved = { ...metadata, tags: [first, second] }
    mocks.invoke.mockResolvedValue(saved)
    await toggleFirst()
    expect(mocks.invoke).toHaveBeenCalledWith('activity:change-tag', { key: row.key, botId: 'bot', tagId: first.id, selected: true })
    expect(mocks.onSaved).toHaveBeenCalledWith(saved)
    expect([...host.querySelectorAll('[type="checkbox"]')].map(node => (node as HTMLInputElement).checked)).toEqual([true, true])
    expect(mocks.invoke.mock.calls.some(([channel]) => channel === 'activity:set-tags')).toBe(false)
  })
  it('retains the reference being edited and retries the exact failed tag intent', async () => {
    await click('Edit')
    const status = host.querySelector('select') as HTMLSelectElement
    await act(async () => { status.value = 'merged'; status.dispatchEvent(new Event('change', { bubbles: true })) })
    mocks.invoke.mockRejectedValueOnce(new Error('Fixture storage temporarily unavailable.'))
    await toggleFirst()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('temporarily unavailable')
    expect(host.textContent).toContain('The reference you are editing is kept')
    expect((host.querySelector('[placeholder="https://github.com/team/repository/pull/123"]') as HTMLInputElement).value).toBe(metadata.pullRequests[0]!.url)
    expect(status.value).toBe('merged')
    mocks.invoke.mockResolvedValueOnce({ ...metadata, tags: [first, second] })
    await click('Retry tag change')
    expect(mocks.invoke.mock.calls[1]).toEqual(mocks.invoke.mock.calls[0])
    expect(host.textContent).not.toContain('Retry tag change')
    mocks.invoke.mockResolvedValueOnce({ ...metadata, tags: [first, second] })
    await click('Save reference')
    expect(mocks.invoke).toHaveBeenLastCalledWith('activity:save-pr', { key: row.key, botId: 'bot', reference: { ...metadata.pullRequests[0], status: 'merged' } })
  })
})
