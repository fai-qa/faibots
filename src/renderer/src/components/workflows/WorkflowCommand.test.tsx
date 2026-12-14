import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Workflow, WorkflowDraft } from '@shared/workflows'
import { goBack, navigate, useUi, type Route } from '../../store/ui'
import { installTestDom } from '../chat/test-dom'
import { clearWorkflowReturn, readWorkflowReturn, rememberWorkflowReturn } from './workflow-return'
import { WorkflowsView } from './WorkflowsView'

const bridge = vi.hoisted(() => ({ invoke: vi.fn(), on: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ ...bridge, errorMessage: String }))
const target: Workflow = { id: 'target', revision: 3, updatedAt: 2, name: 'Review',
  steps: [{ kind:'review', id:'check', name:'Check draft' }] }
const other: Workflow = { ...target, id: 'other', steps: [{ kind:'review', id:'publish', name:'Publish draft' }] }
const command = {kind:'workflows', workflowId:target.id, reviewRevision:target.revision} as const
const listeners = new Set<() => void>()
let flows: Workflow[]
let root: Root
let host: HTMLElement
beforeEach(async () => {
  vi.clearAllMocks()
  const dom = installTestDom(), create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const el = create(tag)
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') })
    if (tag === 'option') Object.defineProperty(el, 'value', { get: () => el.getAttribute('value') })
    return el
  })
  clearWorkflowReturn()
  flows = [other, target]
  bridge.on.mockImplementation((channel: string, fn: () => void) => {
    if (channel === 'workflows:changed') listeners.add(fn)
    return () => listeners.delete(fn)
  })
  bridge.invoke.mockImplementation(async (channel: string, req: WorkflowDraft) => {
    if (channel === 'workflows:list') return flows
    if (channel === 'workflows:runs') return []
    if (channel === 'workflows:start') return {id:'new-run'}
    if (channel === 'workflows:save') {
      const saved = { ...req, id:'recovered', revision:1, updatedAt:10 }
      flows = [saved, ...flows]
      return saved
    }
    throw Error(channel)
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = (await import('react-dom/client')).createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.parentNode?.removeChild(host)
  vi.restoreAllMocks()
  expect(listeners.size).toBe(0)
  useUi.setState(useUi.getInitialState())
  clearWorkflowReturn()
})

async function open(route: Route = command) {
  useUi.setState({ route })
  await act(async () => root.render(<WorkflowsView/>))
}
function button(label: string) {
  return [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') || item.textContent?.trim()) === label)
}
async function click(label: string) {
  const el = button(label)
  expect(el, label).toBeDefined()
  await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles:true })) })
}
async function refresh(...definitions: Workflow[]) {
  flows = definitions
  await act(async () => { for (const fn of listeners) fn() })
}
const starts = () => bridge.invoke.mock.calls.filter(([channel]) => channel === 'workflows:start')

it('opens the exact namesake and sends only on explicit start, using the reviewed revision', async () => {
  await open({kind:'workflows',workflowId:target.id})
  expect(button('Start run')).toBeUndefined()
  await act(async () => navigate(command))
  expect(button('Edit Check draft')).toBeDefined()
  expect(button('Edit Publish draft')).toBeUndefined()
  expect(host.textContent).toContain('Version 3 · target')
  expect(button('Start run')?.hasAttribute('disabled')).toBe(false)
  await click('Use example')
  await refresh(target, other)
  expect(starts()).toEqual([])
  await click('Start run')
  expect(starts()).toEqual([['workflows:start', {id:target.id, revision:3, input:expect.stringContaining('Order 104')}]])
})

it('keeps an unsaved draft but still opens the linked run when returning from activity', async () => {
  const route = { kind: 'workflows', workflowId: target.id, runId: 'pruned-run' } as const
  const draft = { ...target, name: 'Pending edit' }
  rememberWorkflowReturn({ key: target.id, initial: target, draft }, route)
  await open(route)
  expect(host.textContent).toContain('The linked run is no longer in recent history.')
  expect(host.querySelector<HTMLInputElement>('[aria-label="Workflow name"]')?.value).toBe('Pending edit')
  expect(button('Edit Publish draft')).toBeUndefined()
  await act(async () => navigate({ kind: 'tasks', view: 'activity' }))
  expect(readWorkflowReturn(route)?.draft.name).toBe('Pending edit')
  expect(starts()).toEqual([])
})

it('opens settings for a paused workflow without resuming it or running after a resume', async () => {
  flows = [other, { ...target, paused:true }]
  await open()
  expect(button('Resume workflow')).toBeDefined()
  expect(button('Start run')).toBeUndefined()
  await refresh(other, { ...target, revision:4 })
  expect(button('Pause new runs')).toBeDefined()
  expect(button('Start run')).toBeUndefined()
  expect(starts()).toEqual([])
  expect(bridge.invoke.mock.calls.some(([name]) => name === 'workflows:organize')).toBe(false)
})

it('requires a new review after a stale link or live edit, retaining typed run input', async () => {
  await open({ ...command, reviewRevision:2 })
  expect(button('Start run')).toBeUndefined()
  await click('Use version 3')
  await click('Use example')
  await refresh(other, { ...target, revision:4 })
  expect(button('Start run')?.hasAttribute('disabled')).toBe(true)
  await click('Start run')
  expect(starts()).toEqual([])
  await click('Use version 4')
  expect(starts()).toEqual([])
  await click('Start run')
  expect(starts()).toEqual([['workflows:start', {id:target.id, revision:4, input:expect.stringContaining('Order 104')}]])
})

it('never falls through to a different workflow on a missing link, empty ID or live deletion', async () => {
  await open({ ...command, workflowId:'missing' })
  expect(button('Back to workflows')).toBeDefined()
  expect(host.querySelector('[aria-label="Workflow editor"]')).toBeNull()
  await act(async () => navigate({kind:'workflows',reviewRevision:3}))
  expect(button('Back to workflows')).toBeDefined()
  await act(async () => navigate({ ...command, workflowId:'' }))
  expect(bridge.invoke.mock.calls.some(([name]) => name === 'workflows:runs')).toBe(false)
  await act(async () => navigate(command))
  expect(button('Start run')).toBeDefined()
  await refresh(other)
  expect(button('Start run')).toBeUndefined()
  expect(button('Edit Publish draft')).toBeUndefined()
  await click('Back to workflows')
  expect(button('Edit Publish draft')).toBeDefined()
  expect(button('Start run')).toBeUndefined()
  expect(starts()).toEqual([])
})

it('blocks start while the workflow list cannot be revalidated and recovers on retry', async () => {
  await open()
  bridge.invoke.mockRejectedValueOnce(Error('Could not refresh workflows'))
  await refresh(target)
  expect(host.textContent).toContain('Could not refresh workflows')
  expect(button('Start run')?.hasAttribute('disabled')).toBe(true)
  await click('Retry')
  expect(button('Start run')?.hasAttribute('disabled')).toBe(false)
  expect(starts()).toEqual([])
})

it('does not open late run history over a different workflow selected during the request', async () => {
  await open()
  let finish!: (run: {id:string}) => void
  bridge.invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await click('Start run')
  await act(async () => navigate({ ...command, workflowId:other.id }))
  await act(async () => finish({id:'first-run'}))
  expect(button('Edit Publish draft')).toBeDefined()
  expect(button('Start run')).toBeDefined()
  expect(starts()).toEqual([['workflows:start', {id:target.id, revision:3, input:''}]])
})

it('pins the first canvas as lists reorder and keeps dirty edits through update and deletion until an explicit copy', async () => {
  flows = [target, other]
  await open({kind:'workflows'})
  await click('Add step')
  await click('Request approval')
  await refresh(other, { ...target, revision:4 })
  expect(host.textContent).toContain('A newer version was saved')
  await refresh(other)
  expect(button('Edit Request approval')).toBeDefined()
  expect(button('Edit Publish draft')).toBeUndefined()
  expect(button('Run workflow')).toBeUndefined()
  expect(bridge.invoke.mock.calls.some(([name]) => name === 'workflows:save')).toBe(false)
  await click('Save as new workflow')
  const saved = bridge.invoke.mock.calls.find(([name]) => name === 'workflows:save')![1] as WorkflowDraft
  expect(saved).not.toHaveProperty('id')
  expect(saved).not.toHaveProperty('revision')
  expect(saved.steps.map(step => step.name)).toEqual(['Check draft','Request approval'])
  expect(button('Edit Request approval')).toBeDefined()
  expect(starts()).toEqual([])
})

it('reapplies a repeated command after closing the panel or switching locally to a namesake', async () => {
  await open()
  await click('Close panel')
  expect(button('Start run')).toBeUndefined()
  await act(async () => navigate(command))
  expect(button('Start run')).toBeDefined()
  await click('Reviewother')
  await click('Run workflow')
  expect(button('Edit Publish draft')).toBeDefined()
  await act(async () => navigate(command))
  expect(button('Edit Check draft')).toBeDefined()
  await click('Start run')
  expect(starts()).toEqual([['workflows:start', {id:target.id, revision:3, input:''}]])
})

it('preserves submitted edits on navigation if the pending save fails', async () => {
  await open({kind:'workflows',workflowId:target.id})
  await click('Add step')
  await click('Request approval')
  let fail!: () => void
  bridge.invoke.mockImplementationOnce(() => new Promise((_resolve, reject) => {
    fail = () => reject(new Error('The workflow changed.'))
  }))
  await click('Save workflow')
  await act(async () => navigate({ ...command, workflowId:other.id }))
  await act(async () => fail())
  expect(readWorkflowReturn(command)?.draft.steps).toHaveLength(2)
  await act(async () => goBack())
  expect(button('Edit Request approval')).toBeDefined()
  expect(starts()).toEqual([])
})

it('does not let a late save clear another workflow’s unsaved changes', async () => {
  await open({kind:'workflows',workflowId:target.id})
  await click('Add step')
  await click('Request approval')
  let finish!: () => void
  bridge.invoke.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ...target, revision: 4 })
  }))
  await click('Save workflow')
  await act(async () => navigate({kind:'workflows',workflowId:other.id}))
  await click('Add step')
  await click('Request approval')
  await act(async () => finish())
  expect(button('Edit Publish draft')).toBeDefined()
  expect(button('Save workflow')).toBeDefined()
  expect(button('Run workflow')?.hasAttribute('disabled')).toBe(true)
  await click('Workflow actions')
  expect(button('Delete workflow')?.hasAttribute('disabled')).toBe(true)
  expect(readWorkflowReturn(command)).toBeUndefined()
})

it('restores edits after opening another workflow command in the mounted view', async () => {
  await open({kind:'workflows',workflowId:target.id})
  await click('Add step')
  await click('Request approval')
  await act(async () => navigate({ ...command, workflowId:other.id }))
  expect(readWorkflowReturn(command)?.draft.steps).toHaveLength(2)
  expect(button('Edit Publish draft')).toBeDefined()
  await act(async () => navigate({kind:'workflows',workflowId:target.id}))
  expect(button('Edit Request approval')).toBeDefined()
  expect(button('Save workflow')).toBeDefined()
  expect(starts()).toEqual([])
})

it('returns to a new unsaved workflow after following a command from the general canvas', async () => {
  await open({kind:'workflows'})
  await click('New workflow')
  await click('Request approval')
  await act(async () => navigate(command))
  expect(button('Start run')).toBeDefined()
  await act(async () => goBack())
  expect(button('Start run')).toBeUndefined()
  expect(button('Edit Request approval')).toBeDefined()
  expect(button('Save workflow')).toBeDefined()
  expect(starts()).toEqual([])
})
