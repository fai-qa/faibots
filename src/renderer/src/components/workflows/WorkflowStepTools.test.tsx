import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { seedMockData } from '../../lib/mock-seed'
import { useData } from '../../store/data'
import { installTestDom } from '../chat/test-dom'
import { WorkflowStepTools } from './WorkflowStepTools'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), updateBot: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: String }))
vi.mock('../../store/actions', () => ({ updateBot: mocks.updateBot }))
const seed = seedMockData(1)
const row = { server: { ...seed.mcp[0]!.server, id: 'dispatch', name: 'Dispatch desk', enabled: true }, status: { state: 'ready' as const, toolCount: 2 } }
const bot = { ...seed.bots[0]!, mcpServerIds: [row.server.id], toolPermissions: { delete_key: 'never' as const } }
const append = vi.fn()
const bind = vi.fn()
let root: Root
let container: HTMLDivElement

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.invoke.mockResolvedValue([{ name: 'lookup_delivery', toolKey: 'read_key', disabled: false }, { name: 'remove_delivery', toolKey: 'delete_key', disabled: false }])
  useData.setState({ mcp: [row], settings: { ...seed.settings, permissionPreset: 'configured', botPermissionPresets: {}, toolPermissions: {} }, botMap: new Map([[bot.id,bot]]) })
  const dom = installTestDom(), create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const el = create(tag)
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') })
    if (tag === 'option') Object.defineProperty(el, 'value', { get: () => el.getAttribute('value') })
    return el
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = (await import('react-dom/client')).createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.parentNode?.removeChild(container)
  useData.setState(useData.getInitialState())
  vi.restoreAllMocks()
})

async function choose(index: number, value: string) {
  await act(async () => {
    const select = container.querySelectorAll('select')[index]!
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
async function click(label: string) {
  const button = [...container.querySelectorAll('button')].find(el => el.textContent === label)!
  await act(async () => button.dispatchEvent(new MouseEvent('click', { bubbles: true })))
}

it('adds the chosen live tool to bot instructions after checking cached access and effective permissions', async () => {
  await act(async () => root.render(<WorkflowStepTools bot={bot} prompt="Check dispatch." add={append} bind={bind}/>))
  expect(mocks.invoke).not.toHaveBeenCalled()
  await choose(0, row.server.id)
  expect(mocks.invoke.mock.calls).toEqual([['mcp:tools', { id: row.server.id, cacheOnly: true }]])
  expect(container.textContent).toContain('lookup_delivery · Requires approval')
  expect(container.textContent).toContain('remove_delivery · Blocked')
  await choose(1, 'lookup_delivery')
  await click('Add tool to instructions')
  expect(append).toHaveBeenCalledWith('Check dispatch.\nUse the lookup_delivery tool from Dispatch desk for this step.')
  await click('Require successful tool call')
  expect(bind).toHaveBeenCalledWith({name:'lookup_delivery',connection:'Dispatch desk',binding:{serverId:row.server.id,toolKey:'read_key'}})
  await act(async () => useData.setState({ settings: { ...seed.settings, permissionPreset: 'explore' } }))
  expect(container.textContent).toContain('Explore only blocks connector tools')
  expect(mocks.invoke).toHaveBeenCalledTimes(1)
  expect(mocks.updateBot).not.toHaveBeenCalled()
})

it('requires deliberate approval before giving the assigned bot persistent access, preserving its other grants', async () => {
  const ungranted = { ...bot, mcpServerIds: ['existing'] }
  useData.setState({ botMap: new Map([[bot.id,ungranted]]) })
  await act(async () => root.render(<WorkflowStepTools bot={ungranted} prompt="" add={append} bind={bind}/>))
  await choose(0, row.server.id)
  await click('Review bot access')
  expect(mocks.invoke).not.toHaveBeenCalled()
  expect(mocks.updateBot).not.toHaveBeenCalled()
  await click('Grant connection')
  expect(mocks.updateBot).toHaveBeenCalledWith(bot.id, { mcpServerIds: ['existing', row.server.id] })
})

it('selects an app action from discovered capabilities and records the exact required binding', async () => {
  await act(async () => root.render(<WorkflowStepTools bot={bot} prompt="" actionMode add={append} bind={bind}/>))
  expect(mocks.invoke).not.toHaveBeenCalled()
  await choose(0, row.server.id)
  await choose(1, 'lookup_delivery')
  await click('Use this action')
  expect(bind).toHaveBeenCalledWith({ name:'lookup_delivery', connection:'Dispatch desk', binding:{serverId:'dispatch',toolKey:'read_key'} })
  expect(append).not.toHaveBeenCalled()
  expect(mocks.updateBot).not.toHaveBeenCalled()
})
