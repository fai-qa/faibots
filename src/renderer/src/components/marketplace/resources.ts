import type { AppSettings, Bot, ProviderConfig, Skill } from '@shared/domain'
import { workflowSetupIssue } from '../../lib/workflow-participants'
import { modelSetupIssue } from '../../lib/providers'
import { plural } from '../../lib/format'
import { chartStyles, newFiles, visualModes, type VisualStart } from '../../lib/output-options'
import type { FileFormat } from '../../lib/office/download'
import { dashboardLink } from '../workspace/navigation'
import { botInactive } from '@shared/bot-availability'
import { DIRECT_APPS, directAppFor, connectionBrand } from '@shared/direct-apps'
import type { MarketplaceListing } from '@shared/marketplace'
import type { PluginSummary, PluginCatalogEntry } from '@shared/plugins'
import type { Workflow } from '@shared/workflows'
import { APP_CATALOG, connectionStatus, isComposioConnection } from '../../lib/app-catalog'
import { directorySearch } from '../../lib/composer-draft'
import { browserPresetMode } from '../../lib/connector-presets'
import { skillSourceLabel } from '../../lib/skill-source'
import type { McpRow } from '../../store/data'

export const groups = ['Bots', 'Apps', 'Plugins', 'Skills', 'Workflows'] as const
export type Group = typeof groups[number]
export type Scope = Group | 'All' | 'Plugins & apps'
export function inScope(group: Group, scope: Scope) {
  return scope === 'All' || group === scope || scope === 'Plugins & apps' && (group === 'Apps' || group === 'Plugins')
}
export type Focus =
  | { kind: 'app'; id?: string }
  | { kind: 'connections'; tab: 'connected' | 'advanced' }
  | { kind: 'server'; id: string }
  | { kind: 'plugin'; id?: string; importing?: boolean }
  | { kind: 'skill'; id?: string; botId?: string; private?: boolean }

interface Resource {
  key: string
  group: Group
  title: string
  brand?: string
  category: string
  description: string
  arabic?: string
  status: string
  added: boolean
  setup: boolean
  featured?: boolean
  includedWith?: string
  action: string
  destination: Focus | { kind: 'bot'; id: string } | { kind: 'workflow'; id: string; revision: number }
    | { kind: 'visual'; start: VisualStart } | { kind: 'document'; format: FileFormat } | { kind: 'dashboard' }
  installed?: Pick<Bot, 'id' | 'name' | 'handle'>[]
  subtitle?: string
}
export type Listing = Resource & { name: string; task: string; search: string }
export interface Sources {
  catalog: MarketplaceListing[]
  bots: Map<string, Bot>
  apps?: typeof APP_CATALOG
  providers: ProviderConfig[]
  settings: AppSettings | null
  connections: McpRow[]
  bundles: PluginCatalogEntry[]
  plugins: PluginSummary[]
  skills: Skill[]
  workflows: Workflow[]
}

const normalize = (value: string) => directorySearch(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// Index only display metadata, never connector configuration, skill bodies, workflow
// prompts, imported instructions, or the user's chat. No discovery or sign-in calls.
export function listings({ catalog, bots, apps = APP_CATALOG, connections, settings, providers, bundles, plugins, skills, workflows }: Sources): Listing[] {
  const rows: Listing[] = []
  const add = (item: Resource, extra: string[] = []) => {
    const name = normalize(item.title)
    const task = normalize([item.arabic, item.description, item.category].join(' '))
    rows.push({ ...item, name, task, search: normalize([name, task, item.group, item.subtitle, ...extra].join(' ')) })
  }
  for (const item of catalog) {
    const copies = (item.installs ?? []).filter(copy => bots.has(copy.botId))
    const installed = copies.map(copy => bots.get(copy.botId)!)
    const active = installed.filter(bot => !botInactive(bot))
    const setup = !!installed.length && active.every(bot => !!modelSetupIssue(bot.model, providers))
    const status = !installed.length ? 'Available' : !active.length ? installed.every(bot => bot.availability === 'archived') ? 'Archived' : 'Paused'
      : setup ? 'Choose a model' : copies.some(copy => copy.version !== item.version) ? 'Check version' : 'Added'
    add({ key: 'bot:' + item.id, group: 'Bots', title: item.name, category: item.category,
      description: item.description, arabic: item.taskAr, featured: item.featured,
      added: !!installed.length, installed: installed.map(({ id, name, handle }) => ({ id, name, handle })),
      setup, status, action: 'Review bot', destination: { kind: 'bot', id: item.id },
      subtitle: [item.label !== item.category && item.label, item.skillNames.length && plural(item.skillNames.length, 'skill'),
        'v' + item.version].filter(Boolean).join(' · ') },
    [item.label, item.requirements, item.example?.prompt ?? '', item.example?.result ?? '', item.example?.deliverable ?? '',
      ...item.skillNames, ...installed.flatMap(bot => [bot.name, bot.handle])])
    for (const skill of new Set(item.skillNames)) {
      if (installed.some(bot => skills.some(s => s.ownerBotId === bot.id && s.name === skill))) continue
      add({ key: 'bot-skill:' + item.id + ':' + skill, group: 'Skills', title: skill,
        category: 'Bot skills', description: item.description, arabic: item.taskAr, added: false, setup: false,
        status: 'Included', includedWith: item.name, subtitle: 'Private to ' + item.name,
        action: 'Review bot', destination: { kind: 'bot', id: item.id } }, [item.name, item.requirements, 'مهارة'])
    }
  }

  // The help a user needs may already be built into the desktop app.
  // Use the same entry points as the composer. Opening an editor never exports a file.
  const builtIn = { group: 'Apps', category: 'Built-in tools', status: 'Built in', added: true, setup: false } as const
  add({ ...builtIn, key: dashboardLink.kind, title: dashboardLink.label, description: dashboardLink.detail,
    arabic: dashboardLink.arabic, action: 'Open', destination: { kind: dashboardLink.kind } }, [dashboardLink.keywords])
  for (const { format, title, detail, arabic, keywords } of newFiles) {
    add({ ...builtIn, key: 'file:' + format, title, description: detail, arabic,
      subtitle: 'New .' + format + ' file · No account needed', action: 'Start draft',
      destination: { kind: 'document', format } }, [keywords])
  }
  for (const [mode, label] of visualModes) {
    const chart = mode === 'chart'
    const start: VisualStart = mode === 'chart' ? { mode, style: chartStyles[0].value } : { mode }
    add({ ...builtIn, key: 'visual:' + mode, title: label + (chart ? ' editor' : ' diagram'),
      description: chart ? 'Make charts offline. Paste a table from Excel or enter numbers, then preview the result.' :
        mode === 'process' ? 'Turn the steps of a process into a diagram offline.' : 'Arrange milestones in a timeline offline.',
      arabic: chart ? 'أنشئ رسمًا بيانيًا من جدول بيانات.' : mode === 'process' ? 'ارسم مخططًا لخطوات العمل.' : 'أنشئ جدولًا زمنيًا للمراحل.',
      subtitle: 'Export to PNG, SVG, Word or PowerPoint',
      action: 'Open editor', destination: { kind: 'visual', start } },
    chart ? ['graph', 'رسم بياني', 'مخطط بياني', ...chartStyles.map(style => style.label)] : ['diagram', 'مخطط', mode === 'timeline' ? 'جدول زمني' : ''])
  }
  for (const app of apps) {
    const direct = connections.filter(row => directAppFor(row.server)?.id === app.id)
    const browser = app.route === 'browser'
    const relevant = browser ? connections.filter(row => browserPresetMode(row.server)) : direct
    const linked = relevant.find(row => row.server.enabled && row.status.state === 'ready') ?? relevant[0]
    const shared = !linked && app.route === 'composio' && connections.some(row => isComposioConnection(row.server))
    add({ key: 'app:' + app.id, group: 'Apps', brand: app.id, title: app.name, category: app.category, description: app.description,
      status: linked ? connectionStatus(linked) : shared ? 'Check app access' : 'Set up',
      added: !!linked, setup: !linked?.server.enabled || linked.status.state === 'error',
      subtitle: browser ? 'On this computer' : app.route === 'direct' ? 'Direct connection' : 'Review connection options',
      action: 'View app', destination: { kind: 'app', id: app.id } },
    [app.example, app.route, DIRECT_APPS.some(entry => entry.id === app.id) ? 'direct mcp' : '', 'connection connector تطبيق'])
  }
  for (const row of connections) {
    const { id, name, enabled } = row.server
    const brand = directAppFor(row.server)
    const duplicate = connections.some(other => other.server.id !== id && other.server.name === name)
    add({ key: 'server:' + id, group: 'Apps', brand: connectionBrand(row.server), title: name, category: 'Saved connections',
      description: 'Review which tools are available and who can use this connection.',
      added: true, setup: !enabled || row.status.state === 'error', status: connectionStatus(row),
      subtitle: [brand?.name, duplicate && 'ID ' + id.slice(-6), enabled && row.status.state === 'ready' && row.status.toolCount + ' tools'].filter(Boolean).join(' · '),
      action: 'Manage', destination: { kind: 'server', id } }, ['MCP connector اتصال'])
  }

  const byId = new Map(plugins.map(item => [item.id, item]))
  const catalogById = new Map(bundles.map(item => [item.id, item]))
  for (const id of new Set([...byId.keys(), ...catalogById.keys()])) {
    const plugin = byId.get(id), entry = catalogById.get(id)
    const source = plugin ?? entry!
    const resources = plugin?.resources ?? [...entry!.manifest.skills, ...entry!.manifest.connectors]
    const servers = plugin?.resources.filter(item => item.kind === 'connector').map(item => connections.find(c => c.server.id === item.serverId)) ?? []
    const missing = servers.some(row => !row)
    const changed = servers.some(row => row && (row.server.enabled !== plugin?.active || row.status.state === 'error'))
    const update = !!plugin && !!entry && plugin.version.localeCompare(entry.manifest.version, 'en', { numeric: true }) < 0
    const setup = missing || changed || !plugin?.active && !!servers.length
    // An imported bundle can reuse a catalog ID. Only identify a single known endpoint.
    const connectors = plugin ? servers.map(row => row?.server) : entry!.manifest.connectors
    const brand = connectors.length === 1 && connectors[0] ? connectionBrand(connectors[0]) : undefined
    add({ key: 'plugin:' + id, group: 'Plugins', brand, title: source.name, description: source.description,
      category: 'Bundles', added: !!plugin, setup, action: plugin ? 'Manage' : 'Review bundle', destination: { kind: 'plugin', id },
      status: !plugin ? 'Available' : missing ? 'Missing connection' : changed ? 'Review setup' : update ? 'Update available' : plugin.active ? 'Activated' : setup ? 'Connectors off' : 'Installed',
      subtitle: [id, 'v' + (plugin?.version ?? entry!.manifest.version)].join(' · ') },
    ['plugin bundle إضافة', ...resources.map(r => r.name)])
    if (entry && !plugin) for (const skill of entry.manifest.skills) {
      add({ key: 'bundle-skill:' + id + ':' + skill.name, group: 'Skills', title: skill.name,
        category: 'Bundle skills', description: skill.description, added: false, setup: false,
        status: 'Included', includedWith: entry.name, subtitle: 'Part of ' + entry.name,
        action: 'Review bundle', destination: { kind: 'plugin', id } }, [entry.name, 'مهارة'])
    }
  }

  const assignees = new Map<string, Bot[]>()
  for (const bot of bots.values()) for (const id of bot.skillIds) {
    if (!assignees.has(id)) assignees.set(id, [])
    assignees.get(id)!.push(bot)
  }
  for (const skill of skills) {
    const owner = skill.ownerBotId ? bots.get(skill.ownerBotId) : undefined
    if (skill.source === 'bot' && !owner) continue
    const assigned = owner ? [owner] : assignees.get(skill.id) ?? []
    const active = assigned.filter(bot => !botInactive(bot))
    const target = active[0] ?? assigned[0]
    add({ key: 'skill:' + skill.id, group: 'Skills', title: skill.name, description: skill.description,
      category: skillSourceLabel(skill), added: true, setup: !active.length,
      status: !assigned.length ? 'Unassigned' : !active.length ? 'Bots inactive' : 'Assigned',
      action: 'Review skill', destination: { kind: 'skill', id: skill.id, botId: target?.id, private: !!owner },
      subtitle: [target && '@' + target.handle, assigned.length > 1 && '+' + (assigned.length - 1) + ' more', skill.readOnly && 'Read only'].filter(Boolean).join(' · ') },
    ['مهارة', ...assigned.flatMap(bot => [bot.handle, bot.name])])
  }
  for (const flow of workflows) {
    const tasks = flow.steps.filter(step => step.kind === 'task')
    const setup = !!workflowSetupIssue(flow.steps, { bots, providers, connections, settings })
    const duplicate = workflows.some(other => other.id !== flow.id && other.name === flow.name && other.folder === flow.folder)
    add({ key: 'workflow:' + flow.id, group: 'Workflows', title: flow.name, category: flow.folder || 'Saved workflows',
      description: flow.steps.map(step => step.name).join(' → '), added: true, setup: setup || !!flow.paused,
      status: flow.paused ? 'Paused' : setup ? 'Review setup' : 'Saved',
      subtitle: [plural(flow.steps.length, 'step'), 'v' + flow.revision, duplicate && flow.id.slice(-6)].filter(Boolean).join(' · '),
      action: 'Review workflow', destination: { kind: 'workflow', id: flow.id, revision: flow.revision } },
    ['سير العمل', ...tasks.map(step => bots.get(step.botId)?.name ?? '')])
  }
  return rows
}

export type Filter = 'All' | 'Featured' | 'In workspace' | 'Needs setup' | 'Available'
export function search(rows: Listing[], query: string, group: Scope, category: string, filter: Filter): Listing[] {
  const q = normalize(query)
  const terms = q.split(' ').filter(Boolean)
  const hits: { row: Listing; rank: number }[] = []
  for (const row of rows) {
    // The complete resource already appears under All. Expand its individual
    // skills in the Skills view, or when searching for that skill by name.
    if (row.includedWith && group === 'All' && (!q || !row.name.includes(q))) continue
    if (!inScope(row.group, group) || category && category !== row.category) continue
    if (filter === 'Featured' && !row.featured || filter === 'In workspace' && !row.added ||
      filter === 'Needs setup' && !row.setup || filter === 'Available' && row.added) continue
    if (terms.some(term => !row.search.includes(term))) continue
    const rank = !q ? row.featured ? 0 : row.added ? 1 : 2 :
      row.name === q ? 0 : row.name.startsWith(q) ? 1 : row.name.includes(q) ? 2 :
        row.task.includes(q) ? 3 : terms.every(term => row.task.includes(term)) ? 4 : 5
    hits.push({ row, rank })
  }
  return hits.sort((a, b) => a.rank - b.rank).map(hit => hit.row)
}
