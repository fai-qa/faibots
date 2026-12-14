import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WorkBrief } from '@shared/work-brief'
import { setProjects } from '../../store/data'
import { installTestDom } from './test-dom'
import { SaveWorkPage } from './SaveWorkPage'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), navigate: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, on: () => () => {}, errorMessage: (e: Error) => e.message }))
vi.mock('../../store/ui', () => ({ navigate: mocks.navigate }))
const brief = { id: 'brief', conversationId: 'original', revision: 4 } as WorkBrief
const one = { id: 'aa-01152324', name: 'Quarterly', description: '', createdAt: 0, updatedAt: 0 }
const two = { ...one, id: 'bb-12341234' }
let host: HTMLDivElement
let root: Root
let allowed: typeof one[]
const choices = () => [...host.querySelectorAll('option')].map(node => node.textContent)
const button = (label: string) => [...host.querySelectorAll('button')].find(node => node.textContent === label)!
async function click(label: string) {
  expect(button(label)?.hasAttribute('disabled')).toBe(false)
  await act(async () => { button(label).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
async function choose(value: string) {
  const select = host.querySelector('select')!
  await act(async () => { select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })) })
}

beforeEach(async () => {
  const dom = installTestDom()
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const element = create(tag)
    if (tag === 'select') Object.defineProperty(element, 'options', { get: () => element.querySelectorAll('option') })
    return element
  })
  allowed = [one, two]
  setProjects([one, two])
  mocks.invoke.mockReset().mockImplementation(async (channel: string) => {
    if (channel === 'content:work-destinations') return { projects: allowed }
    if (channel === 'content:save-work') return { id: 'page', projectId: two.id }
    throw new Error('Unexpected request')
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
  await act(async () => root.render(<SaveWorkPage brief={brief} />))
  await click('Save to project')
})

afterEach(async () => {
  await act(async () => root.unmount())
  setProjects([])
  host.parentNode?.removeChild(host)
  vi.restoreAllMocks()
})

it('drops a choice on close and never silently substitutes a newly eligible sole project', async () => {
  await choose(one.id)
  await click('Close')
  await click('Save to project')
  expect(button('Save accepted result').hasAttribute('disabled')).toBe(true)
  await choose(one.id)
  allowed = [two]
  await act(async () => setProjects([one, two, { ...one, id: 'new', name: 'New' }]))
  expect(choices()).toEqual(['Choose a project', 'Quarterly · 12341234'])
  expect(button('Save accepted result').hasAttribute('disabled')).toBe(true)
  await choose(two.id)
  await click('Save accepted result')
  expect(mocks.invoke).toHaveBeenCalledWith('content:save-work', { conversationId: 'original', workId: 'brief', revision: 4, projectId: two.id })
  await click('Open saved Page in project')
  expect(mocks.navigate).toHaveBeenCalledWith({ kind: 'project', id: two.id, pageId: 'page' })
})

it('shows a newly eligible project and clears the old choice when the accepted revision changes', async () => {
  const more = { ...one, id: 'third', name: 'New' }
  await choose(two.id)
  allowed = [one, two, more]
  await act(async () => setProjects(allowed))
  expect(choices()).toEqual(['Choose a project', 'Quarterly · 01152324', 'Quarterly · 12341234', 'New'])
  await act(async () => root.render(<SaveWorkPage brief={{ ...brief, revision: 5 }} />))
  await click('Save to project')
  expect(button('Save accepted result').hasAttribute('disabled')).toBe(true)
})
