import { describe, expect, it } from 'vitest'
import type { MarketplaceListing } from '@shared/marketplace'
import type { Workflow, WorkflowStep } from '@shared/workflows'
import { seedMockData } from '../../lib/mock-seed'
import { chartStyles, documentFormats, visualModes } from '../../lib/output-options'
import { listings, search, type Sources } from './resources'
import { collections } from './collections'
import { APP_CATALOG } from '../../lib/app-catalog'

const seed = seedMockData(1)
const secret = 'unsearchable-private-content'
const listing: MarketplaceListing = { id: 'sample', name: 'Numbers', category: 'Analysis', featured: true, label: 'Operations',
  description: 'Analyze an uploaded table.', requirements: 'CSV or Excel spreadsheet', taskAr: 'مقارنة المبيعات',
  version: '2', skillNames: ['check-total'] }

function workspace(): Sources {
  const bot = { ...seed.bots[0]!, id: 'person', name: 'Numbers', handle: 'numbers', soul: secret,
    model: { providerId: 'p-anthropic', modelId: 'sample' }, mcpServerIds: ['one'], skillIds: ['weekly'] }
  return {
    bots: new Map([[bot.id, bot]]), providers: seed.providers, settings: seed.settings,
    catalog: [{ ...listing }], connections: [{ server: { ...seed.mcp[0]!.server, id: 'one', name: 'Supplies', enabled: true,
      transport: 'stdio', args: [secret], env: { sample: secret }, customInstructions: secret, disabledTools: [] },
      status: { state: 'stopped' } }],
    bundles: [], plugins: [], skills: [{ ...seed.skills[0]!, id: 'weekly', dir: secret }],
    workflows: []
  }
}

describe('live marketplace', () => {
  it('lists every app and plugin exactly once, even without a workspace or provider', () => {
    const sources = workspace()
    sources.connections = []
    sources.providers = []
    sources.plugins = [{ id: 'local', name: 'My plugin', description: 'Local', active: false, version: '1', resources: [] }]
    const rows = listings(sources)
    const all = search(rows, '', 'All', '', 'All')
    const discover = collections(all, 'All')
    expect(discover.flatMap(section => section.items.map(row => row.key)).sort()).toEqual(all.map(row => row.key).sort())
    expect(discover[0]).toMatchObject({ title: 'Popular', preview: 6 })
    expect(discover[0]!.items.slice(0, 2).map(row => row.title)).toEqual(['Google Drive', 'Gmail'])
    expect(discover[1]).toMatchObject({ title: 'New & noteworthy', preview: 6 })
    const directory = search(rows, '', 'Plugins & apps', '', 'All')
    const shown = collections(directory, 'Plugins & apps').flatMap(section => section.items.slice(0, section.preview))
    expect(shown.filter(row => row.destination.kind === 'app').map(row => row.brand).sort())
      .toEqual(APP_CATALOG.map(app => app.id).sort())
    expect(shown.some(row => row.key === 'plugin:local')).toBe(true)
    expect(shown.every(row => row.group === 'Apps' || row.group === 'Plugins')).toBe(true)
    expect(search(rows, 'crm', 'Plugins & apps', 'Business', 'Available').map(row => row.key))
      .toEqual(['app:salesforce', 'app:hubspot'])
    expect(search(rows, 'overdue invoices', 'All', '', 'All')[0]?.key).toBe('app:stripe')
    expect(search(rows, 'direct mcp', 'Apps', '', 'All').map(row => row.key))
      .toEqual(expect.arrayContaining(['app:stripe', 'app:google-docs']))
  })

  it('checks the actual connector before assigning a brand to an installed plugin or saved server', () => {
    const sources = workspace()
    const name = 'Notion', id = 'notion-tools', description = 'Review selected notes'
    const url = 'https://mcp.notion.com/mcp'
    sources.bundles.push({ id, name, description, manifest: { schemaVersion: 1, id, name, description, version: '1',
      skills: [], connectors: [{ name, transport: 'http', url }] } })
    const brands = () => listings(sources).filter(row => row.key === 'plugin:' + id || row.key === 'server:one').map(r => r.brand)
    expect(brands()).toEqual([undefined, 'notion'])
    sources.plugins.push({ id, name, description, version: '1', active: true,
      resources: [{ kind: 'connector', name, serverId: 'one' }] })
    const server = sources.connections[0]!.server
    Object.assign(server, { name, transport: 'http', url: url + '?different' })
    expect(brands()).toEqual([undefined, undefined])
    server.url = url
    expect(brands()).toEqual(['notion', 'notion'])
    sources.connections = []
    expect(brands()).toEqual([undefined])
  })

  it('finds offline files and Dashboard by the outcome in either language, even before setup', () => {
    const rows = listings({ ...workspace(), providers: [], connections: [], settings: null })
    const first = (q: string) => search(rows, q, 'All', '', 'All')[0]?.destination
    expect(first('عَرْض تَـقْدِيمِي')).toEqual({ kind: 'document', format: 'pptx' })
    expect(first('لوحة التحكم')).toEqual({ kind: 'dashboard' })
    expect(first('dashboard')).toEqual({ kind: 'dashboard' })
    expect(first('import CSV')).toEqual({ kind: 'dashboard' })
    expect(first('جدول بيانات')).toEqual({ kind: 'document', format: 'xlsx' })
    for (const [format, name] of documentFormats) {
      const destination = { kind: 'document', format }
      expect(first(name)).toEqual(destination)
      expect(first('.' + format)).toEqual(destination)
      const hits = search(rows, format, 'Apps', 'Built-in tools', 'In workspace')
      expect(hits.filter(item => item.destination.kind === 'document')).toHaveLength(1)
      expect(hits[0]).toMatchObject({ destination, setup: false, status: 'Built in' })
      expect(search(rows, format, 'All', '', 'Needs setup').some(item => item.destination.kind === 'document')).toBe(false)
    }
    expect(first('رسم بياني')?.kind).toBe('visual')
    expect(first('chart')?.kind).toBe('visual')
    expect(first('analyze spreadsheet')).toEqual({ kind: 'bot', id: 'sample' })
  })

  it('finds tasks, localized descriptions and included skills, tracking actual copies by ID', () => {
    const sources = workspace()
    const rows = listings(sources)
    expect(search(rows, 'analyze spreadsheet', 'Bots', '', 'Available')[0]?.key).toBe('bot:sample')
    expect(search(rows, 'مُـقارنة المبيعات', 'All', 'Analysis', 'Featured')[0]?.status).toBe('Available')
    expect(search(rows, 'check total', 'Skills', '', 'All')[0]?.destination).toEqual({ kind: 'bot', id: 'sample' })
    expect(rows.find(row => row.key === 'bot:sample')?.installed).toEqual([]) // same name alone is not a copy
    const bot = sources.bots.get('person')!
    sources.catalog[0]!.installs = [{ botId: bot.id, version: '1' }]
    bot.name = 'Monthly close'
    const renamed = () => search(listings(sources), 'monthly close', 'Bots', '', 'In workspace')[0]
    expect(renamed()?.status).toBe('Check version')
    expect(JSON.stringify(renamed())).not.toContain(secret)
    sources.providers = []
    expect(renamed()?.setup).toBe(true)
    bot.availability = 'archived'
    expect(renamed()?.status).toBe('Archived')
    sources.bots.clear()
    expect(renamed()).toBeUndefined()
    expect(listings(sources).find(row => row.key === 'bot:sample')?.added).toBe(false)
  })

  it('offers the existing local editors for visual tasks ahead of coincidental name fragments', () => {
    const sources = workspace()
    sources.catalog[0]!.name = 'Team Charter'
    const rows = listings(sources)
    expect(search(rows, 'chart', 'All', '', 'All')[0]?.destination).toEqual({ kind: 'visual',
      start: { mode: 'chart', style: chartStyles[0].value } })
    expect(search(rows, 'جدول زمني', 'Apps', 'Built-in tools', 'In workspace')[0]?.key).toBe('visual:timeline')
    expect(search(rows, 'svg', 'Apps', 'Built-in tools', 'All')).toHaveLength(visualModes.length)
    expect(search(rows, 'svg', 'Apps', 'Built-in tools', 'Needs setup')).toHaveLength(0)
  })

  it('uses live ownership and assignment without indexing supporting files, commands or prompts', () => {
    const sources = workspace()
    sources.skills.push({ ...seed.skills[0]!, id: 'check', name: 'check-total', source: 'bot', ownerBotId: 'person' })
    sources.catalog[0]!.installs = [{ botId: 'person', version: '2' }]
    const assigned = () => search(listings(sources), 'weekly', 'Skills', '', 'All')[0]
    expect(assigned()?.status).toBe('Assigned')
    sources.bots.get('person')!.skillIds = []
    expect(assigned()?.status).toBe('Unassigned')
    const personal = search(listings(sources), 'check total', 'Skills', '', 'All')
    expect(personal).toHaveLength(1)
    expect(personal[0]?.destination).toEqual({ kind: 'skill', id: 'check', botId: 'person', private: true })
    sources.workflows.push({ name: 'Draft', id: 'z', revision: 1, updatedAt: 5,
      steps: [{ id: 'd', kind: 'task', botId: 'person', name: 'Draft', prompt: secret }] })
    expect(JSON.stringify(listings(sources))).not.toContain(secret)
    sources.bots.delete('person')
    expect(listings(sources).some(row => row.key === 'skill:check')).toBe(false)
  })

  it('distinguishes a shared connection from an authorized app and detects missing bundle dependencies', () => {
    const sources = workspace()
    const row = sources.connections[0]!
    Object.assign(row.server, { transport: 'http', url: 'https://connect.composio.dev/mcp' })
    row.status = { state: 'ready', toolCount: 1 }
    sources.plugins.push({ name: 'Local planning', description: 'Check inventory', id: 'desk', version: '2', active: true,
      resources: [{ kind: 'connector', name: 'Supplies', serverId: 'one' }] })
    const find = (key: string) => listings(sources).find(r => r.key === key)
    expect(find('app:gmail')).toMatchObject({ added: false, setup: true, status: 'Check app access' })
    expect(find('server:one')).toMatchObject({ added: true, setup: false, status: 'Connected' })
    expect(find('plugin:desk')?.status).toBe('Activated')
    row.server.enabled = false
    expect(find('plugin:desk')?.status).toBe('Review setup')
    expect(find('server:one')?.status).toBe('Disabled')
    sources.connections = []
    expect(find('plugin:desk')?.status).toBe('Missing connection')
    expect(find('server:one')).toBeUndefined()
  })

  it('checks mandatory tasks using the same bot, provider and connector rules as the run review', () => {
    const sources = workspace()
    const requiredTool = { name: 'list', connection: 'Supplies', binding: { serverId: 'one', toolKey: 'tool-list' } }
    const step: WorkflowStep = { id: 's', name: 'Read items', kind: 'task', botId: 'person', prompt: 'Count', requiredTool }
    const flow: Workflow = { id: 'w', name: 'Order', revision: 2, updatedAt: 55, steps: [
      { id: 'branch', kind: 'condition', name: 'If requested', contains: 'yes', otherwise: 's' },
      { ...step, id: 'optional', botId: 'removed' }, step
    ] }
    sources.workflows.push(flow)
    const issues = () => search(listings(sources), 'Order', 'Workflows', '', 'Needs setup')
    expect(issues()).toEqual([])
    sources.connections[0]!.server.disabledTools.push('list')
    expect(issues()).toHaveLength(1)
    sources.connections[0]!.server.disabledTools = []
    sources.bots.get('person')!.mcpServerIds = []
    expect(issues()).toHaveLength(1)
    sources.bots.get('person')!.mcpServerIds = 'all'
    expect(issues()).toEqual([])
    sources.providers = []
    expect(issues()).toHaveLength(1)
    flow.paused = true
    expect(issues()[0]?.status).toBe('Paused')
  })
})
