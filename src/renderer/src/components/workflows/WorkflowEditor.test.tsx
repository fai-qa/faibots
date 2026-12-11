import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Workflow, WorkflowDraft, WorkflowRun } from '@shared/workflows'
import { seedMockData } from '../../lib/mock-seed'
import { installTestDom } from '../chat/test-dom'
import { WorkflowEditor } from './WorkflowEditor'
import { navigate, useUi } from '../../store/ui'
import { clearWorkflowReturn, readWorkflowReturn } from './workflow-return'

const bridge = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ ...bridge, errorMessage: (err: Error) => err.message }))
const bots = seedMockData(1).bots
const saved = vi.fn(), close = vi.fn(), testStep = vi.fn(), viewResult = vi.fn()
const initial: Workflow = { id: 'ops', name: 'Operations', revision: 3, updatedAt: 100,
  steps: [{ id: 'brief', kind: 'task', name: 'Prepare brief', botId: bots[0]!.id, prompt: 'Write a short summary.' }, { id: 'check', kind: 'review', name: 'Review brief' }] }
const result: WorkflowRun = { id: 'review-test', workflowId: initial.id, name: initial.name, revision: 3, testStepId: 'check',
  startedAt: 10000, updatedAt: 20000, status: 'completed', input: 'Shipment ready.', steps: [initial.steps[1]!],
  receipts: [{ status: 'done', detail: 'Approved by you.', output: 'Shipment ready.', endedAt: 20000 }], cursor: 1, output: 'Shipment ready.' }
let root: Root, host: HTMLDivElement

beforeEach(async () => {
  vi.clearAllMocks()
  clearWorkflowReturn()
  useUi.setState({ route: { kind: 'workflows' } })
  const dom = installTestDom(), create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const el = create(tag)
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') })
    if (tag === 'option') Object.defineProperty(el, 'value', { get: () => el.getAttribute('value') })
    return el
  })
  host = document.createElement('div'); document.body.appendChild(host)
  root = (await import('react-dom/client')).createRoot(host)
  bridge.invoke.mockImplementation(async (channel: string, value: WorkflowDraft) => {
    if (channel !== 'workflows:save') throw Error(channel)
    return { ...value, id: value.id || 'saved', revision: (value.revision || 0) + 1, updatedAt: 1000 }
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.parentNode?.removeChild(host); vi.restoreAllMocks()
  clearWorkflowReturn()
  useUi.setState(useUi.getInitialState())
})

async function render(draft: WorkflowDraft, run?: WorkflowRun, available = bots) {
  await act(async () => root.render(<WorkflowEditor initial={draft} bots={available} saved={saved} close={close} testStep={testStep} result={run} viewResult={viewResult}/>))
}
function button(name: string) { return [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') || item.textContent?.trim()) === name) }
async function click(name: string) {
  const el = button(name)
  expect(el, name).toBeDefined()
  await act(async () => el!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
}

it('keeps the inspector and reports the validation error when an incomplete draft refuses a connection', async () => {
  const inspect = vi.fn()
  const draft: WorkflowDraft = { name: 'Shipping review', steps: [
    { id: 'brief', kind: 'task', name: 'Prepare brief', botId: bots[0]!.id, prompt: 'Prepare the brief.' },
    { id: 'dispatch', kind: 'task', name: 'Dispatch', botId: bots[0]!.id, prompt: 'Review the brief.', source: { stepId: 'missing' } }
  ] }
  await act(async () => root.render(<WorkflowEditor initial={draft} bots={bots} saved={saved} close={close} onInspectStep={inspect}/>))
  await click('Connect next step from Prepare brief')
  await click('Receive connection at Dispatch')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Change the input of “Dispatch” first')
  expect(inspect).not.toHaveBeenCalled()
  expect(host.textContent).not.toContain('Workflow path updated.')
  expect(button('Undo')).toBeUndefined()

  await click('Connect output from Prepare brief')
  await click('Receive connection at Dispatch')
  expect(inspect).toHaveBeenCalledTimes(1)
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(host.textContent).toContain('Step input updated.')
})

it('authors and saves a first approval step directly on a blank canvas with no bot available', async () => {
  await render({ name: '', steps: [] }, undefined, [])
  expect(host.querySelector('[aria-label="Choose a step"]')).toBeTruthy()
  await click('Request approval')
  expect(host.querySelector('[aria-label="Step settings"]')).toBeTruthy()
  expect(button('Test step')).toBeUndefined()
  await click('Save workflow')
  expect(bridge.invoke).toHaveBeenCalledWith('workflows:save', expect.objectContaining({ name: 'Untitled workflow', steps: [expect.objectContaining({ kind: 'review', name: 'Request approval' })] }))
  expect(saved).toHaveBeenCalledTimes(1)
})

it('keeps the selected step editable when a required bot or app is missing', async () => {
  await render({ name: 'Retrieve shipment', steps: [] }, undefined, [])
  await click('Use an app'); await click('Save workflow')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Choose an available bot')
  expect(bridge.invoke).not.toHaveBeenCalled()
  expect(host.querySelector('[aria-label="Assigned bot"]')).toBeTruthy()
})

it('inserts before a selected node, undoes a removal, and saves the new execution sequence', async () => {
  await render(initial)
  expect(host.querySelector('[aria-label="Step settings"]')).toBeNull()
  await click('Insert step before Review brief')
  await click('Request approval'); await click('Remove step'); await click('Undo')
  await click('Save workflow')
  const payload = bridge.invoke.mock.calls[0]![1] as WorkflowDraft
  expect(payload.revision).toBe(3)
  expect(payload.steps.map(step => step.name)).toEqual(['Prepare brief','Request approval','Review brief'])
})

it('inserts on the actual alternate wire, preserving the matching route when saved', async () => {
  await render({ ...initial, steps: [
    { id:'decision', name:'Urgent?', kind:'condition', contains:'rush', otherwise:null },
    { id:'rush', name:'Rush review', kind:'review' }
  ] })
  await click('Insert on no-match path from Urgent?')
  expect(host.textContent).toContain('No-match path from Urgent?')
  await click('Request approval'); await click('Save workflow')
  const draft = bridge.invoke.mock.calls[0]![1] as WorkflowDraft
  expect(draft.steps[0]).toMatchObject({ id:'decision', otherwise:draft.steps[2]!.id })
  expect(draft.steps[1]).toMatchObject({ id:'rush', next:null })
  expect(draft.steps[2]).toMatchObject({ kind:'review', name:'Request approval' })
})

it('maps a stored step test to its actual node and shows its dated output and run link', async () => {
  await render(initial, result)
  await click('Edit Prepare brief')
  expect(host.querySelector('[aria-label="Step result"]')).toBeNull()
  await click('Edit Review brief')
  expect(host.querySelector('[aria-label="Step result"]')?.textContent).toContain('Shipment ready.')
  expect(host.querySelector('time')?.getAttribute('dateTime')).toBe(new Date(20000).toISOString())
  await click('View run'); expect(viewResult).toHaveBeenCalledWith(result.id)
  await click('Test step'); expect(testStep).toHaveBeenCalledWith('check')
  await click('Add step'); await click('Condition')
  await click('Edit Review brief')
  expect(host.querySelector('[aria-label="Step result"]')).toBeNull()
  expect(button('Test step')).toBeUndefined()
  await click('Undo'); await click('Edit Review brief')
  expect(host.querySelector('[aria-label="Step result"]')).toBeTruthy()
  await render({ ...initial, revision: 4, name: 'Updated operations' }, result)
  expect(host.querySelector('[aria-label="Step result"]')).toBeNull()
  expect(host.querySelector<HTMLInputElement>('[aria-label="Workflow name"]')?.value).toBe('Updated operations')
})

it('keeps unsaved changes visible if the saved revision changes in another view', async () => {
  await render(initial)
  await click('Add step'); await click('Request approval')
  await render({ ...initial, name: 'Different title', revision: 4 })
  expect(host.textContent).toContain('A newer version was saved')
  expect(host.querySelector<HTMLInputElement>('[aria-label="Workflow name"]')?.value).toBe(initial.name)
  expect(button('Edit Request approval')).toBeDefined()
})

it('returns from connection settings to the unsaved app step after unmounting the editor', async () => {
  await render({ name: 'Package lookup', steps: [] })
  await click('Use an app')
  await click('Manage apps')
  expect(useUi.getState().route).toEqual({ kind: 'settings', section: 'connectors' })
  const returning = readWorkflowReturn()!
  expect(returning.stepId).toBe(returning.draft.steps[0]?.id)
  expect(bridge.invoke).not.toHaveBeenCalled()
  await act(async () => root.render(null))
  navigate({ kind: 'workflows' })
  await render(returning.initial)
  expect(host.querySelector('[aria-label="Step settings"]')?.textContent).toContain('Use an app')
  expect(button('Manage apps')).toBeDefined()
  expect(host.querySelector('[aria-label="Workflow name"]')).toHaveProperty('value', 'Package lookup')
  expect(button('Save workflow')).toBeDefined()
  expect(readWorkflowReturn()).toBeUndefined()
  expect(bridge.invoke).not.toHaveBeenCalled()
})

it('recovers dirty changes made to a saved workflow when Settings opens from the sidebar', async () => {
  await render(initial)
  await click('Add step')
  await click('Request approval')
  await act(async () => navigate({ kind: 'settings', section: 'general' }))
  const returning = readWorkflowReturn()
  expect(returning?.initial.id).toBe(initial.id)
  expect(returning?.draft.steps).toHaveLength(3)
  await act(async () => root.render(null))
  navigate({ kind: 'workflows' })
  await render(initial)
  expect(host.querySelector('[aria-label="Step settings"]')?.textContent).toContain('Step 3 of 3')
  await click('Save workflow')
  expect(bridge.invoke.mock.calls[0]?.[1]).toMatchObject({ id: 'ops', revision: 3, steps: returning!.draft.steps })
  expect(readWorkflowReturn()).toBeUndefined()
})

it('preserves a newly imported draft before its first manual edit', async () => {
  const imported = { name: 'Imported review', steps: [initial.steps[1]!] }
  await render(imported)
  await click('Edit Review brief')
  await act(async () => navigate({ kind: 'settings', section: 'connectors' }))
  const returning = readWorkflowReturn()!
  expect(returning.draft.steps).toEqual(imported.steps)
  await act(async () => root.render(null))
  navigate({ kind: 'workflows' })
  await render(returning.initial)
  expect(button('Save workflow')).toBeDefined()
  expect(host.querySelector('[aria-label="Step settings"]')?.textContent).toContain('Request approval')
})

it('keeps edits to A when another review is opened and saved, and restores only A to its editor', async () => {
  const other: Workflow = { ...initial, id: 'shipping', name: 'Shipping' }
  await render(initial)
  await click('Add step'); await click('Request approval')
  await act(async () => navigate({ kind: 'dashboard' }))
  await act(async () => root.render(null))
  const reviewRoute = { kind: 'workflows', workflowId: other.id, runId: 'shipping-run' } as const
  navigate(reviewRoute)
  expect(readWorkflowReturn(reviewRoute)).toBeUndefined()
  await render(other)
  expect(button('Edit Request approval')).toBeUndefined()
  await click('Add step'); await click('Condition')
  await act(async () => navigate({ kind: 'settings', section: 'general' }))
  await act(async () => root.render(null))
  expect(readWorkflowReturn({ workflowId: other.id })?.draft.steps.at(-1)?.kind).toBe('condition')
  expect(readWorkflowReturn({ workflowId: initial.id })?.draft.steps.at(-1)?.kind).toBe('review')
  navigate(reviewRoute)
  await render(other)
  await click('Remove step')
  await click('Add step'); await click('Request approval')
  await click('Save workflow')
  expect(saved).toHaveBeenCalledWith(expect.objectContaining({ id: other.id }))
  expect(readWorkflowReturn({ workflowId: initial.id })?.draft.steps).toHaveLength(3)
  expect(readWorkflowReturn({ workflowId: other.id })).toBeUndefined()
  await act(async () => root.render(null))
  navigate({ kind: 'workflows', workflowId: initial.id })
  await render(initial)
  expect(button('Edit Request approval')).toBeDefined()
  expect(host.querySelector('[aria-label="Workflow name"]')).toHaveProperty('value', 'Operations')
  expect(readWorkflowReturn()).toBeUndefined()
})
