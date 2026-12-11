import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot, ModelInfo, ProviderConfig } from '@shared/domain'
import { useData } from '../../store/data'
import { installTestDom } from '../chat/test-dom'
import { BotModelDialog, ChatModelPicker } from './BotModelChooser'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), updateBot: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: String }))
vi.mock('../../store/actions', () => ({ updateBot: mocks.updateBot }))

function provider(id: string, kind: ProviderConfig['kind'], defaultModelId: string): ProviderConfig {
  return { id, label: id, kind, defaultModelId, enabled: true, hasApiKey: true, createdAt: 1, updatedAt: 1 }
}
const codex = provider('Subscription', 'codex', 'think-1')
const local = provider('Local', 'openai-compatible', 'local-default')
const researcher = { id: 'one', name: 'Researcher', handle: 'researcher', model: { providerId: codex.id, modelId: 'think-1', effort: 'high', speed: 'fast' } } as Bot
const planner = { id: 'two', name: 'Planner', handle: 'planner', model: { providerId: local.id, modelId: '' } } as Bot
const models: Record<string, ModelInfo[]> = {
  Subscription: [
    { id: 'think-1', label: 'Think One', supportsTools: true, effortLevels: ['low','high'], speedTiers: ['fast','ultrafast'] },
    ...Array.from({ length: 7 }, (_, i) => ({ id: 'long-' + i, label: 'Long model ' + i, supportsTools: true }))
  ],
  Local: [{ id: 'local-default', label: 'Local baseline', supportsTools: true }, { id: 'other', label: 'Other engine', supportsTools: true, effortLevels: ['medium'] }]
}
let root: Root, host: HTMLElement
beforeEach(async () => {
  const dom = installTestDom()
  Object.defineProperty(dom, 'oninput', { value: null, configurable: true })
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const el = create(tag)
    if (tag === 'input') Object.defineProperty(el, 'type', { get: () => el.getAttribute('type') ?? 'text', set: value => el.setAttribute('type', value) })
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') })
    return el
  })
  useData.setState({ providers: [codex, local], providerTests: {} })
  mocks.invoke.mockReset().mockImplementation(async (_channel: string, req: {id: string}) => models[req.id])
  mocks.updateBot.mockReset().mockResolvedValue(researcher)
  host = document.createElement('div'); document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.parentNode?.removeChild(host); vi.restoreAllMocks() })
function control(name: string) {
  return ['button','select','input'].flatMap(tag => [...document.body.querySelectorAll<HTMLElement>(tag)])
    .find(el => el.getAttribute('aria-label') === name || el.textContent === name)
}
async function click(name: string) {
  const el = control(name)
  expect(el, name).toBeDefined()
  await act(async () => { if (el?.tagName === 'INPUT') (el as HTMLInputElement).checked = true; el!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
async function fill(name: string, value: string) {
  const el = control(name) as HTMLInputElement | HTMLSelectElement | undefined
  expect(el, name).toBeDefined()
  await act(async () => { el!.value = value; el!.dispatchEvent(new Event(el!.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })) })
}

it('keeps the model list lazy, searches its full catalog, expands older choices, and cancels without saving', async () => {
  await act(async () => root.render(<ChatModelPicker members={[researcher]} />))
  expect(mocks.invoke).not.toHaveBeenCalled()
  const trigger = document.body.querySelector('button')!
  expect(trigger.getAttribute('aria-label')).toContain('Researcher')
  await act(async () => { trigger.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  expect(mocks.invoke).toHaveBeenCalledWith('providers:models', { id: 'Subscription' })
  expect(control('More options')?.getAttribute('aria-expanded')).toBe('false')
  expect(control('Reasoning effort')).toBeUndefined()
  expect(control('Speed')).toBeUndefined()
  expect(control('Enter a model ID')).toBeUndefined()
  expect(control('Manage connections')).toBeUndefined()
  expect(document.body.querySelector('[role="dialog"]')?.textContent).not.toContain('think-1')
  expect(control('Long model 6')).toBeUndefined()
  await click('More models (5)')
  expect(control('Long model 6')).toBeDefined()
  await click('Show fewer models')
  await fill('Search models', 'LONG 6')
  expect(control('Long model 6')).toBeDefined()
  expect(control('Think One')).toBeUndefined()
  await click('Close')
  expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  expect(trigger.textContent).toContain('Think One')
  expect(mocks.invoke).toHaveBeenCalledTimes(1)
  expect(mocks.updateBot).not.toHaveBeenCalled()
})

it('commits advertised effort and speed together for the selected bot', async () => {
  await act(async () => root.render(<BotModelDialog members={[researcher]} onClose={() => {}} />))
  await click('More options')
  expect(control('Manage connections')).toBeDefined()
  expect(document.body.textContent).toContain('think-1')
  expect(control('Reasoning effort')?.textContent).toContain('LowHigh')
  expect(control('Speed')?.textContent).toContain('FastUltrafast')
  await fill('Reasoning effort','low')
  await fill('Speed', 'ultrafast')
  await click('Use this model')
  expect(mocks.updateBot).toHaveBeenCalledExactlyOnceWith('one', { model: { providerId: 'Subscription', modelId: 'think-1', effort: 'low', speed: 'ultrafast' } })
})

it('requires a named group member, switches providers without leaking preferences, and leaves every other bot untouched', async () => {
  await act(async () => root.render(<BotModelDialog members={[researcher, planner]} group onClose={() => {}} />))
  expect(mocks.invoke).not.toHaveBeenCalled()
  expect(control('Connection')).toBeUndefined()
  await fill('Group member','one')
  await fill('Connection','Local')
  await click('More options')
  expect(control('Speed')).toBeUndefined()
  expect(control('Reasoning effort')).toBeUndefined()
  await click('Other engine')
  expect(control('Reasoning effort')?.textContent).toBe('Provider defaultMedium')
  await fill('Reasoning effort','medium')
  await click('Use this model')
  expect(mocks.updateBot).toHaveBeenCalledExactlyOnceWith('one', { model: { providerId: 'Local', modelId: 'other', effort:'medium' } })
})

it('recovers from a failed listing with an exact model ID, and preserves the pending choice after a failed save', async () => {
  mocks.invoke.mockRejectedValueOnce(Error('offline'))
  mocks.updateBot.mockResolvedValueOnce(undefined).mockResolvedValueOnce(planner)
  const close = vi.fn()
  await act(async () => root.render(<BotModelDialog members={[planner]} onClose={close} />))
  expect(control('Retry')).toBeDefined()
  await click('Enter a model ID')
  await fill('Model ID','custom-local')
  expect(control('Speed')).toBeUndefined()
  await click('Use this model')
  expect(document.body.textContent).toContain('Could not save')
  expect(close).not.toHaveBeenCalled()
  await click('Use this model')
  expect(mocks.updateBot).toHaveBeenLastCalledWith('two', { model: {providerId: 'Local', modelId: 'custom-local'} })
  expect(close).toHaveBeenCalledOnce()
})

it('preserves an older unadvertised effort until explicitly reset', async () => {
  const previous = { ...planner, model: { ...planner.model, effort: 'max' as const } }
  const close = vi.fn()
  await act(async () => root.render(<BotModelDialog members={[previous]} onClose={close} />))
  await click('More options')
  expect(document.body.textContent).toContain('Previously saved effort: Maximum')
  await click('Use this model')
  expect(mocks.updateBot).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
  await click('Reset saved effort')
  await click('Use this model')
  expect(mocks.updateBot).toHaveBeenCalledExactlyOnceWith('two', {model:{providerId:'Local',modelId:''}})
})

it('offers connection recovery immediately when the saved connection is unavailable', async () => {
  useData.setState({ providers: [{ ...codex, enabled: false }] })
  await act(async () => root.render(<BotModelDialog members={[researcher]} onClose={() => {}} />))
  expect(document.body.textContent).toContain('Add or enable a connection')
  expect(control('Manage connections')).toBeDefined()
  expect(mocks.invoke).not.toHaveBeenCalled()
})

it('keeps confirmed effort and speed when applying an unchanged route while the catalog is offline', async () => {
  const bot: Bot = { ...researcher, model: { ...researcher.model, preferencesVersion: 1 } }
  mocks.invoke.mockRejectedValueOnce(Error('Catalog offline'))
  const close = vi.fn()
  await act(async () => root.render(<BotModelDialog members={[bot]} onClose={close} />))
  expect(control('Retry')).toBeDefined()
  await click('Use this model')
  expect(mocks.updateBot).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
})
