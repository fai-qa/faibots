import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings, Bot, McpServerStatus } from '@shared/domain'
import { seedMockData } from '../../lib/mock-seed'
import { useData, type McpRow } from '../../store/data'
import { installTestDom } from '../chat/test-dom'
import { ConnectionToolAccess } from './ConnectionToolAccess'
import { ConnectorsSection } from './ConnectorsSection'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), openBot: vi.fn(), openDetails: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: String }))
vi.mock('../../store/actions', () => ({ openBot: mocks.openBot }))
vi.mock('../../store/ui', async original => ({ ...await original<typeof import('../../store/ui')>(), openDetails: mocks.openDetails }))

const seed = seedMockData(1)
const tools = [
  { name: 'read', disabled: false, toolKey: 'mcp__read__123' },
  { name: 'edit', disabled: false, toolKey: 'mcp__edit__456' },
  { name: 'remove', disabled: true, toolKey: 'mcp__remove__789' },
  { name: 'comment', disabled: false, toolKey: 'mcp__comment__012' }
]
const first: Bot = { ...seed.bots[0]!, id: 'first', name: 'fai', isPrimary: true, mcpServerIds: 'all', toolPermissions: { mcp__edit__456: 'never' } }
const second: Bot = { ...seed.bots[1]!, id: 'second', name: 'Scout', isPrimary: false, mcpServerIds: [], toolPermissions: {} }
const settings: AppSettings = { ...seed.settings, permissionPreset: 'configured', botPermissionPresets: {}, toolPermissions: { mcp__read__123: 'always' } }
const current: McpRow = { server: { ...seed.mcp[0]!.server, id: 'connection', name: 'Team', enabled: true }, status: { state: 'ready', toolCount: 4 } }
let host: HTMLDivElement
let root: Root

beforeEach(async () => {
  vi.clearAllMocks()
  mocks.invoke.mockResolvedValue(tools)
  mocks.openBot.mockResolvedValue(undefined)
  useData.setState({ bots: [first, second], settings })
  const dom = installTestDom()
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const el = create(tag)
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') })
    if (tag === 'option') Object.defineProperty(el, 'value', { get: () => el.getAttribute('value') })
    return el
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.parentNode?.removeChild(host)
  useData.setState(useData.getInitialState())
  vi.restoreAllMocks()
})

async function render(row = current) {
  await act(async () => root.render(<ConnectionToolAccess row={row} />))
}

async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(el => el.textContent === label)
  expect(button, label).toBeDefined()
  await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

describe('connection tool access', () => {
  it('reaches saved official and custom connectors through the normal connection settings', async () => {
    const github: McpRow = { ...current, server: { ...current.server, id: 'github', name: 'GitHub', transport: 'http', url: 'https://api.githubcopilot.com/mcp/' } }
    useData.setState({ mcp: [github, current] })
    await act(async () => root.render(<ConnectorsSection />))
    const card = host.querySelector('[aria-label="Explore GitHub"]')!
    expect(card).not.toBeNull()
    await act(async () => { card.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(host.querySelector('[aria-label="Bot tool access for GitHub"]')).not.toBeNull()
    expect(mocks.invoke).not.toHaveBeenCalled()
    await click('Your connections (2)')
    expect(host.querySelector('[aria-label="Bot tool access for Team"]')).not.toBeNull()
    const custom = host.querySelector('[aria-label="Bot tool access for Team"]')!.querySelector('button')!
    await act(async () => { custom.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(mocks.invoke.mock.calls).toEqual([['mcp:tools', { id: current.server.id, cacheOnly: true }]])
  })

  it('loads only the selected ready server on request and explains actual grants and effective policy', async () => {
    await render()
    expect(mocks.invoke).not.toHaveBeenCalled()
    await click('Bot tool access')
    expect(mocks.invoke.mock.calls).toEqual([['mcp:tools', { id: current.server.id, cacheOnly: true }]])
    expect(host.textContent).toContain('2 of 4 tools available to fai')
    for (const text of ['1 require', '1 blocked', '1 disabled', 'Allowed without asking', 'Ask before use', 'Disabled on this connection']) {
      expect(host.textContent).toContain(text)
    }
    await act(async () => {
      const el = host.querySelector('select')!
      el.value = second.id
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(host.textContent).toContain('0 of 4 tools available to Scout')
    expect(host.textContent).toContain('no grant')
    await click('Review connector grant')
    expect(mocks.openBot).toHaveBeenCalledWith(second.id)
    expect(mocks.openDetails).toHaveBeenCalledWith('connectors', second.id)
    await click('Review permission mode')
    expect(host.querySelector('[aria-label="Bot permission mode"]')).not.toBeNull()
    expect(mocks.openDetails).toHaveBeenCalledTimes(1)
    expect(mocks.invoke.mock.calls).toHaveLength(1)
  })

  it('does not represent a saved grant as usable by an archived bot', async () => {
    useData.setState({ bots: useData.getState().bots.map(bot => ({ ...bot, availability: 'archived' })) })
    await render()
    await click('Bot tool access')
    expect(host.textContent).toContain('0 of 4 tools available to fai. This bot is archived.')
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('recalculates on policy changes and explains Explore without starting another connection', async () => {
    await render()
    await click('Bot tool access')
    await act(async () => useData.setState({ settings: { ...settings, permissionPreset: 'review' } }))
    expect(host.textContent).toContain('2 require approval')
    expect(host.textContent).not.toContain('Allowed without asking')
    await act(async () => useData.setState({ settings: { ...settings, permissionPreset: 'explore' } }))
    expect(host.textContent).toContain('0 of 4 tools available to fai. Explore only blocks connector tools.')
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })

  it('waits for bot settings and never inspects tools without a bot', async () => {
    await act(async () => useData.setState({ settings: null }))
    await render()
    await click('Bot tool access')
    expect(host.textContent).toContain('Loading bot settings')
    await act(async () => useData.setState({ settings, bots: [] }))
    expect(host.textContent).toContain('Create a bot')
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('discards an in-flight snapshot when the open connection changes', async () => {
    let finish!: (value: typeof tools) => void
    mocks.invoke.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await render()
    await click('Bot tool access')
    mocks.invoke.mockResolvedValueOnce([{ name: 'new-tool', disabled: false, toolKey: 'mcp__fresh__aaa' }])
    await render({ server: { ...current.server, id: 'second-server' }, status: { state: 'ready', toolCount: 1 } })
    await act(async () => finish(tools))
    expect(host.textContent).toContain('1 of 1 tool available')
    expect(host.textContent).toContain('new-tool')
    expect(host.textContent).not.toContain('2 of 4 tools')
    expect(mocks.invoke.mock.calls).toEqual([
      ['mcp:tools', { id: current.server.id, cacheOnly: true }],
      ['mcp:tools', { id: 'second-server', cacheOnly: true }]
    ])
  })

  it.each([
    [false, { state: 'stopped' }, 'connection is off'],
    [true, { state: 'stopped' }, 'no current tool list'],
    [true, { state: 'starting' }, 'after discovery'],
    [true, { state: 'error', message: 'failed' }, 'no current tool list'],
    [true, { state: 'ready', toolCount: 0 }, 'reports no tools']
  ] as [boolean, McpServerStatus, string][])('does not start inspection when enabled=%s and status=%o', async (enabled, status, expected) => {
    await render({ server: { ...current.server, enabled }, status })
    await click('Bot tool access')
    expect(host.textContent).toContain(expected)
    expect(host.textContent).not.toContain('0 of')
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('distinguishes a pending, failed or incomplete tool list from a verified zero', async () => {
    let fail!: (cause: Error) => void
    mocks.invoke.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject }))
    await render()
    await click('Bot tool access')
    expect(host.textContent).toContain('Checking discovered tools')
    await act(async () => fail(new Error('stale connection')))
    expect(host.textContent).toContain('current tool list is unavailable')
    expect(host.textContent).not.toContain('0 of')
    mocks.invoke.mockResolvedValueOnce([{ name: 'legacy', disabled: false }])
    await click('Check again')
    expect(host.textContent).toContain('current tool list is unavailable')
    await click('Check again')
    expect(host.textContent).toContain('2 of 4 tools available')
  })
})
