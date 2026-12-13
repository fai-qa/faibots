import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LIBRARY_FILE_UNAVAILABLE, type LibraryFile } from '@shared/content-library'
import { installTestDom } from '../chat/test-dom'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), on: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, on: mocks.on, errorMessage: (e: Error) => e.message }))
import { ContentLibrary } from './ContentLibrary'

const file: LibraryFile = { id: 'fixture', kind: 'document', name: 'brief.md', source: 'fai', conversationId: 'chat', createdAt: 1 }
const body = 'Fictional decision memo'
let root: Root
let readFailure = ''
function findButton(label: string) { return [...document.querySelectorAll('button')].find(b => b.textContent === label) }
async function click(label: string) {
  const button = findButton(label)
  expect(button).toBeDefined()
  await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

beforeEach(async () => {
  installTestDom()
  readFailure = ''
  mocks.on.mockReset().mockImplementation(() => () => {})
  mocks.invoke.mockReset().mockImplementation(async (channel: string) => {
    if (channel === 'library:files') return {items:[file]}
    if (channel === 'reports:list') return []
    if (channel === 'library:read-file') {
      if (readFailure) throw Error(readFailure)
      return { file, body }
    }
    throw Error('Unexpected channel ' + channel)
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = (await import('react-dom/client')).createRoot(host)
  await act(async () => root.render(<ContentLibrary />))
  await click(file.name)
})
afterEach(async () => { await act(async () => root.unmount()); vi.restoreAllMocks() })

it('keeps the verified preview and successfully retries a transient read error', async () => {
  readFailure = 'Storage is busy.'
  await click('Save text copy')
  expect(document.body.textContent).toContain('Could not save this copy. Storage is busy.')
  expect(document.body.textContent).toContain(body)
  readFailure = ''
  const clicked = vi.fn()
  const create = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation(tag => {
    const node = create(tag)
    if (tag === 'a') Object.assign(node, { click: clicked })
    return node
  })
  await click('Save text copy')
  expect(clicked).toHaveBeenCalledOnce()
  expect(document.body.textContent).not.toContain('Storage is busy.')
  expect(document.body.textContent).toContain(body)
})

it('hides the previously open snapshot after its source is confirmed unavailable', async () => {
  readFailure = LIBRARY_FILE_UNAVAILABLE
  await click('Save text copy')
  expect(document.body.textContent).toContain(LIBRARY_FILE_UNAVAILABLE)
  expect(document.body.textContent).not.toContain(body)
  expect(findButton('Save text copy')).toBeUndefined()
})
