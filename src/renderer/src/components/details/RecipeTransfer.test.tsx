import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '@shared/domain'
import type { MarketplaceRequest } from '@shared/marketplace'
import { installTestDom } from '../chat/test-dom'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), openBot: vi.fn(), toast: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: (error: Error) => error.message }))
vi.mock('../../store/actions', () => ({ openBot: mocks.openBot }))
vi.mock('../../store/ui', () => ({ toast: mocks.toast }))
import { RecipeExportDialog, RecipeImportDialog } from './RecipeTransfer'

const request: Extract<MarketplaceRequest, { kind: 'recipe' }> = {
  token: 'fictional-routine-recipe', kind: 'recipe', entry: { id: 'fictional', name: 'Fictional routine bot', creator: 'fai', version: '1.0.0', sha256: '0'.repeat(64) },
  preview: { recipe: { format: 'faibots.bot-recipe', version: 1, profile: { name: 'Fictional routine bot', label: '', description: '', avatarColor: 'blue', avatarShape: 'egg' }, soul: 'Fictional instructions', memory: [], skills: [], mcpServers: [],
    routines: [{ name: 'Morning brief', prompt: 'Review the report path before enabling', schedule: { kind: 'daily', time: '08:00', days: [1] } }] },
    memory: { profile: 0, log: 0 }, connectors: [], permissions: [], warnings: [] }
}
let root: Root
let host: HTMLDivElement
beforeEach(async () => {
  const dom = installTestDom()
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const element = create(tag)
    if (tag === 'input') Object.defineProperty(element, 'type', { get: () => element.getAttribute('type') ?? '', set: value => element.setAttribute('type', value) })
    return element
  })
  mocks.invoke.mockReset(); mocks.openBot.mockReset(); mocks.toast.mockReset()
  mocks.invoke.mockImplementation(async (channel: string) => channel === 'bots:export-recipe' ? request.preview.recipe : { id: 'created', name: 'Created bot' })
  host = document.createElement('div'); document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client'); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.parentNode?.removeChild(host); vi.restoreAllMocks() })
function button(label: string) { const found = [...document.body.querySelectorAll('button')].find(item => item.textContent === label); expect(found).toBeDefined(); return found! }
const click = (label: string) => act(async () => button(label).dispatchEvent(new MouseEvent('click', { bubbles: true })))
function routineChoice() { const label = [...document.body.querySelectorAll('label')].find(item => item.textContent?.includes('routine definitions')); expect(label).toBeDefined(); return label!.querySelector('input') as HTMLInputElement }
const selectRoutines = () => act(async () => { const input = routineChoice(); input.checked = true; input.dispatchEvent(new MouseEvent('click', { bubbles: true })) })

it('previews routine tasks without importing and Cancel has no import effect', async () => {
  const close = vi.fn()
  await act(async () => root.render(<RecipeImportDialog marketplace={request} onClose={close} />))
  expect(routineChoice().checked).toBe(false)
  expect(document.body.textContent).toContain('Imported routines stay off')
  expect(document.body.textContent).toContain('receiving computer’s local time')
  expect(document.body.textContent).toContain('Review the report path before enabling')
  await selectRoutines(); await click('Cancel')
  expect(close).toHaveBeenCalledOnce()
  expect(mocks.invoke).not.toHaveBeenCalled()
})

it('shows a local sample before import and opens the prompt as an unsent first draft on request', async () => {
  const example = { prompt: 'Compare 38 deliveries with a target of 40.', result: '38 of 40 deliveries met 95% of the target.' }
  const withExample = { ...request, preview: { ...request.preview, example } }
  await act(async () => root.render(<RecipeImportDialog marketplace={withExample} onClose={() => {}} />))
  expect(document.body.textContent).toContain('Sample input' + example.prompt)
  expect(document.body.textContent).toContain('Example result' + example.result)
  expect(mocks.invoke).not.toHaveBeenCalled()
  await click('Create bot with sample draft')
  expect(mocks.invoke.mock.calls.map(([channel]) => channel)).toEqual(['marketplace:import'])
  expect(mocks.openBot).toHaveBeenCalledWith('created', example.prompt)
})

it('leaves routines out by default and sends the choice only after explicit selection', async () => {
  await act(async () => root.render(<RecipeImportDialog marketplace={request} onClose={() => {}} />))
  await click('Create bot')
  expect(mocks.invoke).toHaveBeenCalledWith('marketplace:import', { token: request.token, options: { connectorNames: [] } })
  await act(async () => root.render(<RecipeImportDialog key="selected" marketplace={request} onClose={() => {}} />))
  await selectRoutines(); await click('Create bot')
  expect(mocks.invoke).toHaveBeenLastCalledWith('marketplace:import', { token: request.token, options: { connectorNames: [], includeRoutines: true } })
})

it('reviews a local connection again without silently selecting its replacement', async () => {
  const preview = { ...request.preview, connectors: [{ name: 'Reports', status: 'available' as const, review: 'first-review' }] }
  const refreshed = { ...preview, connectors: [{ ...preview.connectors[0]!, review: 'second-review' }] }
  const close = vi.fn()
  mocks.invoke.mockResolvedValueOnce(preview).mockRejectedValueOnce(new Error('Refresh connections and choose again.'))
    .mockResolvedValueOnce(refreshed)
  await act(async () => root.render(<RecipeImportDialog onClose={close} />))
  const fileInput = [...document.body.querySelectorAll('input')].find(node => node.type === 'file')!
  const file = { size: 10, text: async () => JSON.stringify(preview.recipe) }
  Object.defineProperty(fileInput, 'files', { value: [file] })
  await act(async () => fileInput.dispatchEvent(new Event('change', { bubbles: true })))
  const connection = () => [...document.body.querySelectorAll('label')].find(label => label.textContent?.includes('Reports'))!.querySelector('input')!
  expect(connection().checked).toBe(false)
  await act(async () => { const input = connection(); input.checked = true; input.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  expect(connection().checked).toBe(true)
  await selectRoutines()
  await click('Create bot')
  expect(mocks.invoke).toHaveBeenLastCalledWith('bots:import-recipe', { recipe: preview.recipe,
    options: { connectorNames: ['Reports'], connectorReviews: ['first-review'], includeRoutines: true } })
  expect(close).not.toHaveBeenCalled()
  expect(mocks.openBot).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('Refresh connections and choose again.')
  await click('Refresh connections')
  expect(mocks.invoke).toHaveBeenLastCalledWith('bots:preview-recipe', { recipe: preview.recipe })
  expect(connection().checked).toBe(false)
  expect(routineChoice().checked).toBe(true)
  expect(document.body.textContent).not.toMatch(/first-review|second-review/)
  await act(async () => { const input = connection(); input.checked = true; input.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  await click('Create bot')
  expect(mocks.invoke).toHaveBeenLastCalledWith('bots:import-recipe', { recipe: preview.recipe,
    options: { connectorNames: ['Reports'], connectorReviews: ['second-review'], includeRoutines: true } })
  expect(close).toHaveBeenCalledOnce()
})

it('requires an explicit separate copy for both the empty draft and sample paths', async () => {
  const duplicates = { review: 'current-copies', matches: [
    { botId: 'renamed', name: 'Edited locally', handle: 'edited', installedVersion: '1.0.0' },
    { botId: 'other', name: 'Same name', handle: 'other' }
  ] }
  const example = { prompt: 'Review this task.', result: 'Next steps.' }
  const preview = { ...request.preview, duplicates, example }
  const open = vi.fn()
  await act(async () => root.render(<RecipeImportDialog marketplace={{ ...request, preview }} onClose={() => {}} returnToChat={{ name: 'Planning', open }} />))
  expect(document.body.textContent).toContain('Edited locally')
  expect(document.body.textContent).toContain('Added from version 1.0.0')
  for (const label of ['Create copy', 'Create bot with sample draft', 'Create and return to Planning']) {
    expect(button(label).hasAttribute('disabled')).toBe(true)
    await click(label)
  }
  expect(mocks.invoke).not.toHaveBeenCalled()
  const input = [...document.body.querySelectorAll('label')].find(l => l.textContent?.includes('separate copy'))!.querySelector('input')!
  await act(async () => { input.checked = true; input.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  await click('Create and return to Planning')
  expect(mocks.invoke).toHaveBeenCalledWith('marketplace:import', { token: request.token, options: { connectorNames: [], copyReview: 'current-copies' } })
  expect(open).toHaveBeenCalledWith({ id: 'created', name: 'Created bot' })
  expect(mocks.openBot).not.toHaveBeenCalled()
})

it('can renew a stale copy review even when there are no connections', async () => {
  const match = { botId: 'b', name: 'Local', handle: 'local', installedVersion: '1.0.0' }
  const preview = { ...request.preview, recipe: { ...request.preview.recipe, connectorScope: 'selected' as const },
    duplicates: { review: 'before', matches: [match] } }
  const renewed = { ...preview, duplicates: { review: 'after', matches: [{ ...match, name: 'Renamed' }] } }
  mocks.invoke.mockRejectedValueOnce(new Error('Refresh the review.')).mockResolvedValueOnce({ ...request, preview: renewed })
  await act(async () => root.render(<RecipeImportDialog marketplace={{ ...request, preview }} onClose={() => {}} />))
  const input = [...document.body.querySelectorAll('label')].find(l => l.textContent?.includes('separate copy'))!.querySelector('input')!
  const consent = () => act(async () => { input.checked = true; input.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  await consent()
  await click('Create copy')
  expect(button('Create copy').hasAttribute('disabled')).toBe(true)
  await click('Refresh review')
  expect(document.body.textContent).toContain('Renamed')
  expect(button('Create copy').hasAttribute('disabled')).toBe(true)
  await consent()
  await click('Create copy')
  expect(mocks.invoke).toHaveBeenLastCalledWith('marketplace:import', { token: request.token, options: { connectorNames: [], copyReview: 'after' } })
})

it('sends only the selected marketplace connection reviews', async () => {
  const preview = { ...request.preview, connectors: [
    { name: 'Reports', status: 'available' as const, review: 'reports-review' },
    { name: 'Calendar', status: 'available' as const, review: 'calendar-review' },
    { name: 'Off', status: 'disabled' as const }
  ] }
  await act(async () => root.render(<RecipeImportDialog marketplace={{ ...request, preview }} onClose={() => {}} />))
  const reports = [...document.body.querySelectorAll('label')].find(label => label.textContent?.includes('Reports'))!.querySelector('input')!
  const calendar = [...document.body.querySelectorAll('label')].find(label => label.textContent?.includes('Calendar'))!.querySelector('input')!
  expect(reports.checked).toBe(false)
  expect(calendar.checked).toBe(false)
  await act(async () => { calendar.checked = true; calendar.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  await click('Create bot')
  expect(mocks.invoke).toHaveBeenLastCalledWith('marketplace:import', { token: request.token,
    options: { connectorNames: ['Calendar'], connectorReviews: ['calendar-review'] } })
})

it('can refresh again after all local connections disappear, without silently granting new access', async () => {
  const preview = { ...request.preview, connectors: [{ name: 'Reports', status: 'available' as const, review: 'previous' }] }
  mocks.invoke.mockResolvedValueOnce({ ...request, preview: { ...preview, connectors: [] } })
    .mockResolvedValueOnce({ ...request, preview: { ...preview, connectors: [{ name: 'Notes', status: 'available', review: 'new' }] } })
  await act(async () => root.render(<RecipeImportDialog marketplace={{ ...request, preview }} onClose={() => {}} />))
  await click('Refresh connections')
  expect(document.body.textContent).toContain('No connectors selected.')
  await click('Refresh connections')
  expect(document.body.textContent).toContain('Notes')
  await click('Create bot')
  expect(mocks.invoke).toHaveBeenLastCalledWith('marketplace:import', { token: request.token, options: { connectorNames: [] } })
})

it('exports routine definitions only after selection and re-previews a changed choice', async () => {
  const bot = { id: 'fictional-bot', name: 'Fictional bot', handle: 'fictional' } as Bot
  await act(async () => root.render(<RecipeExportDialog bot={bot} onClose={() => {}} />))
  expect(routineChoice().checked).toBe(false)
  await click('Preview export')
  expect(mocks.invoke).toHaveBeenLastCalledWith('bots:export-recipe', { id: bot.id, options: {} })
  expect(button('Save bot file')).toBeDefined()
  await selectRoutines()
  expect(button('Preview export')).toBeDefined()
  await click('Preview export')
  expect(mocks.invoke).toHaveBeenLastCalledWith('bots:export-recipe', { id: bot.id, options: { includeRoutines: true } })
})
