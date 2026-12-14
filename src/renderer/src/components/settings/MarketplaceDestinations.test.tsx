import { act, type ReactElement } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstalledPlugin, PluginCatalogEntry, PluginPreview } from '@shared/plugins'
import { activationGrants } from '@shared/plugins'
import { seedMockData } from '../../lib/mock-seed'
import { useData, type McpRow } from '../../store/data'
import { useUi } from '../../store/ui'
import { installTestDom } from '../chat/test-dom'
import { ConnectorsSection } from './ConnectorsSection'
import { PluginsTab } from './PluginsTab'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('../../lib/bridge', () => ({ invoke, errorMessage: (err: Error) => err.message }))

const seed = seedMockData(1)
const row = (id: string): McpRow => ({
  server: { ...seed.mcp[0]!.server, id, name: 'Team', transport: 'http', url: `https://${id}.example.invalid/mcp`, enabled: false },
  status: { state: 'stopped' }
})
const entry = (id: string): PluginCatalogEntry => ({
  id, name: 'Review', description: `Included ${id}`,
  manifest: { schemaVersion: 1, id, name: 'Review', description: 'Review notes', version: '1.9.0',
    connectors: [], skills: [{ name: 'read', description: 'Read notes', body: 'Read the selected notes.' }] }
})
const plugin = (id: string): InstalledPlugin => ({
  id, name: 'Review', description: `Installed ${id}`, installedAt: 1, updatedAt: 1, version: '1.10.0', active: false,
  resources: [{ kind: 'connector', name: 'plugin-team', state: 'unchanged', serverId: id }]
})
const preview: PluginPreview = { token: 'only-once', id: 'chosen', action: 'install', name: 'Review', version: '1.9.0',
  conflicts: [], warnings: [], permissions: [], resources: [{ kind: 'skill', name: 'read', change: 'add', detail: 'Read notes' }] }

let host: HTMLDivElement
let root: Root
let installed: InstalledPlugin[]
beforeEach(async () => {
  installed = [plugin('other')]
  invoke.mockReset().mockImplementation(async channel => {
    if (channel === 'plugins:catalog') return [entry('other'), entry('chosen')]
    if (channel === 'plugins:list') return installed
    throw new Error(`Unexpected call to ${channel}`)
  })
  useData.setState({ status: 'ready', mcp: [row('other'), row('chosen')], settings: seed.settings })
  const dom = installTestDom()
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const element = create(tag)
    if (tag === 'input') Object.defineProperty(element, 'type', { get: () => element.getAttribute('type') ?? '', set: value => element.setAttribute('type', value) })
    return element
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = (await import('react-dom/client')).createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.parentNode?.removeChild(host)
  useData.setState(useData.getInitialState())
  useUi.setState(useUi.getInitialState())
  vi.restoreAllMocks()
})

async function render(element: ReactElement) {
  await act(async () => root.render(element))
}
function button(label: string) {
  return [...host.querySelectorAll('button')].find(item => item.textContent === label)
}
async function click(label: string) {
  const node = button(label)
  expect(node, label).toBeDefined()
  expect(node?.hasAttribute('disabled')).toBe(false)
  await act(async () => { node!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
async function accept() {
  const box = host.querySelector('[type="checkbox"]') as HTMLInputElement
  await act(async () => { box.checked = true; box.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

describe('marketplace destinations', () => {
  it('keeps a working custom connection accessible without blocking a separate browser sign-in', async () => {
    const manual = row('manual')
    manual.server.url = 'https://connect.composio.dev/mcp'
    manual.server.enabled = true
    manual.server.authMode = 'none'
    manual.status = { state: 'ready', toolCount: 2 }
    const saved = row('saved')
    saved.server.url = manual.server.url
    saved.server.authMode = 'oauth'
    useData.setState({ mcp: [saved, manual] })
    await render(<ConnectorsSection initialAppId="slack" />)
    expect(button('Manage Composio')).toBeDefined()
    expect(host.textContent).toContain('custom authentication')
    expect(button('Set up Composio plugin')).toBeDefined()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('reuses a saved Composio connection without installing a duplicate or starting sign-in', async () => {
    const saved = row('saved')
    const url = 'https://connect.composio.dev/mcp'
    saved.server.url = url
    saved.server.authMode = 'oauth'
    const bundle = entry('composio')
    bundle.manifest.connectors = [{ name: 'connect', url, transport: 'http', authMode: 'oauth' }]
    invoke.mockImplementation(async channel => channel === 'plugins:catalog' ? [bundle] : [])
    useData.setState({ mcp: [row('other'), saved] })
    await render(<PluginsTab initialPluginId="composio" />)
    expect(button('Review bundle')).toBeUndefined()
    await click('Manage Composio')
    expect(button('Review saved sign-in')).toBeDefined()
    expect(host.textContent).not.toContain('other.example.invalid')
    expect(invoke.mock.calls.map(([channel]) => channel).sort()).toEqual(['plugins:catalog', 'plugins:list'])
  })

  it('uses the ready OAuth connection when another Composio entry is disabled and defers authorization', async () => {
    const disabled = row('disabled')
    const ready = row('ready')
    for (const item of [disabled, ready]) {
      item.server.url = 'https://connect.composio.dev/mcp'
      item.server.authMode = 'oauth'
    }
    ready.server.enabled = true
    ready.status = { state: 'ready', toolCount: 7 }
    useData.setState({ mcp: [disabled, ready] })
    await render(<ConnectorsSection initialAppId="salesforce" deferSignIn />)
    expect(invoke).not.toHaveBeenCalled()
    invoke.mockResolvedValueOnce({ state: 'signed-in', canSignIn: true })
    await click('Review saved sign-in')
    expect(invoke.mock.calls).toEqual([['mcp:auth-status', { id: 'ready' }]])
    expect(host.textContent).toContain('does not mean Gmail, Slack or another app is authorized')
  })

  it('opens one exact app and offers the normal directory for a stale ID', async () => {
    await render(<ConnectorsSection key="app" initialAppId="gmail" />)
    expect(host.textContent).toContain('Start in a chat')
    expect(host.textContent).toContain('Gmail')
    expect(host.querySelector('[aria-label="Search apps"]')).toBeNull()
    await render(<ConnectorsSection key="old" initialAppId="Gmail" />)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('app')
    expect(button('Copy request')).toBeUndefined()
    await click('All apps')
    expect(host.querySelector('[aria-label="Search apps"]')).not.toBeNull()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('focuses a connection by ID and never substitutes another with the same name', async () => {
    await render(<ConnectorsSection initialServerId="chosen" />)
    expect(host.textContent).toContain('chosen.example.invalid')
    expect(host.textContent).not.toContain('other.example.invalid')
    await click('Edit')
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
    await act(async () => useData.setState({ mcp: [row('other')] }))
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('connection')
    expect(host.textContent).not.toContain('other.example.invalid')
    expect(button('Edit')).toBeUndefined()
    await click('All connections')
    expect(host.textContent).toContain('other.example.invalid')
    expect(invoke).not.toHaveBeenCalled()
  })

  it.each(['app', 'server'] as const)('leaves saved sign-in untouched when opening an OAuth %s', async destination => {
    const saved = row('saved')
    saved.server.url = 'https://connect.composio.dev/mcp'
    saved.server.authMode = 'oauth'
    useData.setState({ mcp: [saved] })
    await render(destination === 'app' ? <ConnectorsSection initialAppId="gmail" /> : <ConnectorsSection initialServerId="saved" />)
    expect(invoke).not.toHaveBeenCalled()
    invoke.mockResolvedValueOnce({ state: 'not-connected', canSignIn: true })
    await click('Review saved sign-in')
    expect(invoke.mock.calls).toEqual([['mcp:auth-status', { id: 'saved' }]])
    expect(button('Sign in to Composio')).toBeDefined()
  })

  it.each(['app', 'server'] as const)('routes an inactive %s through its exact owning bundle', async destination => {
    const saved = row('saved')
    saved.server.url = 'https://connect.composio.dev/mcp'
    saved.server.authMode = 'oauth'
    saved.pendingBundle = { id: 'chosen', name: 'Review' }
    useData.setState({ mcp: [saved] })
    await render(destination === 'app' ? <ConnectorsSection initialAppId="gmail" /> : <ConnectorsSection initialServerId="saved" />)
    expect(host.querySelector('[aria-label="Turn on Team"]')).toBeNull()
    expect(button('Review saved sign-in')).toBeUndefined()
    await click('Review bundle')
    expect(useUi.getState().route).toEqual({ kind: 'marketplace', pluginId: 'chosen' })
    expect(invoke).not.toHaveBeenCalled()
  })

  it('warns that an individually enabled connection still works and lets the user turn it off', async () => {
    const saved = row('saved')
    saved.pendingBundle = { id: 'old', name: 'Legacy' }
    saved.server.enabled = true
    useData.setState({ mcp: [saved] })
    await render(<ConnectorsSection deferSignIn initialServerId="saved" />)
    expect(host.textContent).toContain('turned on separately')
    expect(host.querySelector('[aria-label="Turn off Team"]')).not.toBeNull()
    expect(button('Review bundle')).toBeDefined()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('keeps sign-in deferred when switching from a named connection to all connections', async () => {
    const other = row('other')
    other.server.authMode = 'oauth'
    useData.setState({ mcp: [other, row('chosen')] })
    await render(<ConnectorsSection deferSignIn initialServerId="chosen" />)
    await click('All connections')
    expect(button('Review saved sign-in')).toBeDefined()
    expect(invoke).not.toHaveBeenCalled()
  })

  it('manages only the selected bundle connection and returns to the initiating button', async () => {
    const selected = plugin('chosen')
    selected.resources.push({ kind: 'connector', name: 'plugin-other', state: 'changed', serverId: 'other' })
    installed.push(selected)
    const first = row('chosen')
    first.server.authMode = 'oauth'
    useData.setState({ mcp: [row('other'), first] })
    await render(<PluginsTab initialPluginId="chosen" />)
    const manage = async (id: string) => {
      const target = host.querySelector('[data-plugin-connection="' + id + '"]')!
      await act(async () => { target.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    }
    await manage('other')
    expect(host.textContent).toContain('other.example.invalid')
    expect(host.textContent).not.toContain('chosen.example.invalid')
    await click('Back to bundle')
    expect(document.activeElement?.getAttribute('data-plugin-connection')).toBe('other')
    expect(host.textContent).not.toContain('Installed other')
    await manage('chosen')
    expect(host.textContent).toContain('chosen.example.invalid')
    expect(host.textContent).not.toContain('other.example.invalid')
    expect(button('Review saved sign-in')).toBeDefined()
    await act(async () => useData.setState({ mcp: [row('other')] }))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('unavailable')
    expect(button('Edit')).toBeUndefined()
    selected.resources[0]!.state = 'missing'
    await click('Back to bundle')
    expect(host.textContent).toContain('Missing')
    expect(host.querySelector('[data-plugin-connection="chosen"]')).toBeNull()
    expect(host.querySelector('[data-plugin-connection="other"]')).not.toBeNull()
    expect(invoke.mock.calls.every(([name]) => name === 'plugins:catalog' || name === 'plugins:list')).toBe(true)
  })

  it('isolates an exact bundle and avoids advertising a downgrade as an update', async () => {
    installed.push(plugin('chosen'))
    await render(<PluginsTab initialPluginId="chosen" />)
    expect(host.textContent).toContain('Installed chosen')
    expect(host.textContent).not.toContain('Installed other')
    expect(host.textContent).not.toContain('Included other')
    expect(host.textContent).toContain('newer')
    expect(button('Review update')).toBeUndefined()
    expect(invoke.mock.calls.map(([name]) => name).sort()).toEqual(['plugins:catalog', 'plugins:list'])
    await click('Review activation')
    expect(invoke).toHaveBeenCalledWith('plugins:preview-action', { id: 'chosen', action: 'activate' })
  })

  it('keeps a stale bundle separate from namesakes until the user returns to the catalog', async () => {
    await render(<PluginsTab initialPluginId="Review" />)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('bundle')
    expect(button('Review activation')).toBeUndefined()
    expect(button('Review bundle')).toBeUndefined()
    await click('All bundles')
    expect(host.textContent).toContain('Included other')
    expect(host.textContent).toContain('Installed other')
  })

  it('recovers from a failed load and refuses a different bundle returned for review', async () => {
    invoke.mockRejectedValueOnce(new Error('List unavailable'))
    await render(<PluginsTab initialPluginId="chosen" />)
    expect(host.textContent).toContain('List unavailable')
    expect(host.textContent).not.toContain('no longer available')
    installed.push({ ...plugin('chosen'), version: '1.8.0' })
    await click('Refresh')
    invoke.mockResolvedValueOnce({ ...preview, id: 'other', action: 'update' })
    await click('Review update')
    expect(host.textContent).toContain('This bundle changed')
    expect(button('Update bundle')).toBeUndefined()
    invoke.mockResolvedValueOnce({ ...preview, id: 'other', action: 'remove' })
    await click('Review removal')
    expect(button('Remove bundle')).toBeUndefined()
    expect(host.querySelector('[aria-label="Bundle change preview"]')).toBeNull()
  })

  it('discloses current grants and resets consent if the affected bots change', async () => {
    const bot = { ...seed.bots[0]!, name: 'Atlas', mcpServerIds: 'all' as const }
    const limited = { ...seed.bots[1]!, name: 'Limited', mcpServerIds: [] }
    useData.setState({ bots: [bot, limited] })
    await render(<PluginsTab initialPluginId="other" />)
    const resources: PluginPreview['resources'] = [{ kind: 'connector', name: 'Team', serverId: 'chosen', change: 'enable', detail: 'Starts on first use' }]
    invoke.mockResolvedValueOnce({ ...preview, id: 'other', action: 'activate', resources,
      grants: activationGrants(resources, [bot, limited], seed.settings) })
    await click('Review activation')
    expect(host.textContent).toContain('Every enabled connector')
    expect(host.textContent).toContain('Atlas')
    expect(host.textContent).not.toContain('Limited')
    await accept()
    expect(button('Activate connectors')?.hasAttribute('disabled')).toBe(false)
    await act(async () => useData.setState({ bots: [{ ...bot, mcpServerIds: ['chosen'] }, limited] }))
    expect(host.textContent).toContain('Atlas')
    expect(host.textContent).toContain('Bot access changed')
    expect(button('Activate connectors')?.hasAttribute('disabled')).toBe(true)
    await act(async () => useData.setState({ bots: [bot, { ...limited, mcpServerIds: 'all', availability: 'paused' }] }))
    expect(host.textContent).toContain('Limited')
    expect(host.textContent).toContain('paused')
    expect(button('Activate connectors')?.hasAttribute('disabled')).toBe(true)
    await act(async () => useData.setState({ bots: [{ ...bot, availability: 'archived' }], settings: { ...seed.settings, botPermissionPresets: {}, permissionPreset: 'explore' } }))
    expect(host.textContent).toContain('archived')
    expect(host.textContent).toContain('Explore only blocks connector tools')
    await act(async () => useData.setState({ status: 'loading', bots: [] }))
    expect(host.textContent).toContain('Current bot access is unavailable')
    expect(host.textContent).not.toContain('No bot currently')
    expect(invoke).toHaveBeenCalledTimes(3)
  })

  it('discards a spent preview, refreshes and requires fresh approval after a conflict', async () => {
    await render(<PluginsTab initialPluginId="chosen" />)
    invoke.mockResolvedValueOnce(preview)
    await click('Review bundle')
    expect(JSON.parse(invoke.mock.calls.at(-1)![1].manifest).id).toBe('chosen')
    await accept()
    invoke.mockRejectedValueOnce(new Error('Resources changed after the preview.'))
    await click('Install bundle')
    expect(host.textContent).toContain('Resources changed')
    expect(button('Install bundle')).toBeUndefined()
    await click('Refresh')
    invoke.mockResolvedValueOnce({ ...preview, token: 'new', conflicts: ['Skill folder already exists'] })
    await click('Review bundle')
    expect(host.textContent).toContain('Skill folder already exists')
    expect(button('Install bundle')?.hasAttribute('disabled')).toBe(true)
    await click('Refresh')
    expect(button('Install bundle')).toBeUndefined()
    expect(invoke.mock.calls.filter(([name]) => name === 'plugins:apply')).toEqual([['plugins:apply', { token: preview.token }]])
  })

  it('keeps install success and assignment guidance visible when reloading fails', async () => {
    const assign = vi.fn()
    await render(<PluginsTab initialPluginId="chosen" onAssignSkills={assign} />)
    invoke.mockResolvedValueOnce(preview)
    await click('Review bundle')
    await accept()
    invoke.mockResolvedValueOnce({ id: 'chosen', action: 'install', preserved: [] }).mockRejectedValueOnce(new Error('List unavailable'))
    await click('Install bundle')
    expect(host.textContent).toContain('List unavailable')
    expect(host.textContent).toContain('installed')
    expect(button('Review bundle')).toBeUndefined()
    expect(assign).not.toHaveBeenCalled()
    await click('Assign skills')
    expect(assign).toHaveBeenCalledOnce()
    installed.push({ ...plugin('chosen'), version: '1.9.0' })
    await click('Refresh')
    expect(host.textContent).toContain('Installed chosen')
    expect(invoke.mock.calls.filter(([name]) => name === 'plugins:apply')).toHaveLength(1)
  })
})
