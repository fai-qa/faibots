import { FilePlus, Folder, FolderPlus, MessageSquarePlus, Package, PanelLeft, PanelRight, Plug, Plus, RefreshCw, Settings, Workflow } from 'lucide-react'
import { workflowSetupIssue } from '../lib/workflow-participants'
import { SETTINGS_SECTIONS } from '../components/settings/sections'
import { dashboardLink, workspaceLinks } from '../components/workspace/navigation'
import { newFiles } from '../lib/output-options'
import { modKey } from '../lib/format'
import { connectionStatus } from '../lib/app-catalog'
import { navigate, openSettings, useUi, type WorkspacePage } from '../store/ui'
import type { Action, Command } from './registry'
import type { CommandResources } from './useCommandResources'

const aliases: Partial<Record<WorkspacePage, string>> = {
  workflows: 'workflow', schedules: 'schedule', tasks: 'threads'
}
const hints: Partial<Record<WorkspacePage, string>> = {
  workflows: 'Review or run a saved workflow',
  schedules: 'Review routines, triggers and upcoming work',
  tasks: 'Find conversations and past activity',
  dashboard: dashboardLink.detail,
  marketplace: 'Find bots, skills and other resources',
  analytics: 'See activity, model usage and costs',
  library: 'Find saved answers, templates and project pages',
  help: 'Read the guide and learn shortcuts'
}

function workflowActions(resources: CommandResources): Action[] {
  const { workflows, bots, refresh } = resources
  if (workflows.state === 'error') return [{
    id: 'workflow-retry', title: 'Retry loading workflows', detail: 'Refresh the list in this workspace', icon: RefreshCw, run: refresh, keepOpen: true
  }]
  const rows: Action[] = workflows.items.map(flow => {
    const required = flow.steps.flatMap(step => step.kind === 'task' ? [step] : [])
    const problem = workflowSetupIssue(flow.steps, resources)
    const count = required.filter(step => step.requiredTool).length
    const duplicate = workflows.items.some(other => other.id !== flow.id && flow.name === other.name && flow.folder === other.folder)
    return {
      id: 'workflow:' + flow.id, title: flow.name, icon: Workflow,
      hint: [flow.folder, 'Workflow', 'v' + flow.revision, flow.paused && 'Paused', duplicate && flow.id.slice(-6)].filter(Boolean).join(' · '),
      badge: [flow.paused ? 'Paused' : problem ? 'Review setup' : 'Workflow', 'v' + flow.revision,
        duplicate && flow.id.slice(-6)].filter(Boolean).join(' · '),
      detail: [flow.folder, flow.steps.length + ' steps', count && count + ' tool requirements',
        flow.paused ? 'Open settings to resume' : problem ?? 'Review input and access before starting'].filter(Boolean).join(' · '),
      keywords: [flow.folder, ...required.map(step => bots.get(step.botId)?.name)].join(' '),
      run: () => navigate({ kind: 'workflows', workflowId: flow.id, reviewRevision: flow.revision })
    }
  })
  return rows
}

function marketplaceCommands({ connections, plugins, refreshPlugins }: CommandResources): Command[] {
  const apps: Action[] = connections.map(row => {
    const { id, name } = row.server
    const duplicate = connections.some(other => other.server.id !== id && other.server.name === name)
    return {
      id: 'connection:' + id, title: name, icon: Plug, keywords: 'connector connection app اتصال',
      detail: 'Review tools and access for this connection', badge: connectionStatus(row) + (duplicate ? ' · ' + id.slice(-6) : ''),
      run: () => navigate({ kind: 'marketplace', serverId: id })
    }
  })
  apps.push({ id: 'apps-all', title: 'Browse apps', detail: 'Find setup guides and saved connections', icon: Plug,
    run: () => navigate({ kind: 'marketplace', browse: 'Apps' }) })
  const bundles: Action[] = plugins.items.map(plugin => ({
    id: 'bundle:' + plugin.id, title: plugin.name, icon: Package, badge: 'Bundle · v' + plugin.version,
    detail: plugin.id + ' · Review skills and connector settings', keywords: 'plugin ' + plugin.resources.map(item => item.name).join(' '),
    run: () => navigate({ kind: 'marketplace', pluginId: plugin.id })
  }))
  if (plugins.state === 'error') bundles.push({ id: 'bundles-retry', title: 'Retry loading bundles',
    detail: 'Open Skills & plugins in Settings if recovery is needed', icon: RefreshCw, run: refreshPlugins, keepOpen: true })
  bundles.push({ id: 'bundles-all', title: 'Browse plugins', detail: 'Review or import a bundle', icon: Package,
    run: () => navigate({ kind: 'marketplace', browse: 'Plugins' }) })
  return [
    { id: 'apps', slug: 'apps', title: 'Apps and connections', detail: 'Choose a connection to review or set up an app', icon: Plug, keywords: 'تطبيقات اتصالات', children: apps },
    { id: 'bundles', slug: 'bundles', title: 'Plugin bundles', detail: 'Find installed bundles and their resources', icon: Package, keywords: 'إضافات', children: bundles }
  ]
}

/** Ctrl+K and the composer share workspace, project, workflow and settings destinations. */
export function navigationCommands(resources: CommandResources): Command[] {
  const items: Command[] = [
    { id: 'a:new-chat', slug: 'new', title: 'Start a chat', detail: 'Choose one bot or create a group',
      hint: modKey + '⇧N', icon: MessageSquarePlus, keywords: 'new group محادثة جديدة', run: () => navigate({ kind: 'new-chat' }) },
    { id: 'a:new-bot', slug: 'bot', title: 'New Bot', detail: 'Create a specialist and configure its model',
      hint: modKey + 'N', icon: Plus, keywords: 'create بوت', run: () => useUi.setState({ newBotOpen: true }) },
    { id: 'file', slug: 'file', title: 'Create a file', icon: FilePlus, keywords: 'ملف جديد',
      detail: 'Start with a blank local draft and review before saving',
      children: newFiles.map(({ format, title, icon, detail, keywords }) => ({
        id: 'file:' + format, title: 'New ' + title, icon, detail, keywords, badge: '.' + format,
        run: () => useUi.setState({ newFile: format })
      })) }
  ]
  for (const page of workspaceLinks) {
    const link: Action = {
      id: page.kind, title: page.label, icon: page.icon, slug: aliases[page.kind] ?? page.kind,
      detail: hints[page.kind] ?? 'Open ' + page.label,
      keywords: page.kind === 'analytics' ? 'usage spend cost billing tokens activity' :
        page.kind === 'dashboard' ? dashboardLink.arabic + ' ' + dashboardLink.keywords : page.kind,
      run: () => navigate({ kind: page.kind })
    }
    if (page.kind !== 'workflows') items.push(link)
    else {
      const { run, ...group } = link
      const children = workflowActions(resources)
      if (resources.workflows.state === 'loading') children.push({
        id: 'workflow-loading', title: 'Loading workflows…', detail: 'Checking this workspace', icon: Workflow,
        unavailable: 'Checking this workspace', run
      })
      children.push({ id: 'workflow-home', title: 'Open workflows', detail: 'Create, import or manage workflows', icon: Workflow, run })
      items.push({ ...group, keywords: 'سير العمل تدفق تشغيل workflows', children })
    }
  }
  items.push({
    id: 'project', slug: 'project', title: 'Projects', detail: 'Open a project or start a new one', keywords: 'مشروع مشاريع', icon: Folder,
    children: [
      ...resources.projects.map(project => ({
        id: 'project:' + project.id, title: project.name, detail: project.description || 'Open sources and saved work', icon: Folder,
        badge: resources.projects.some(p => p.id !== project.id && p.name === project.name) ? 'Project · ' + project.id.slice(-6) : 'Project',
        run: () => navigate({ kind: 'project', id: project.id })
      })),
      { id: 'project-new', title: 'New project', detail: 'Choose a name and purpose', icon: FolderPlus,
        run: () => useUi.setState({ newProjectOpen: true }) }
    ]
  }, {
    id: 'settings', slug: 'settings', title: 'Settings', icon: Settings, detail: 'Choose what to configure', keywords: 'إعدادات',
    children: SETTINGS_SECTIONS.filter(s => s.id !== 'usage').map(section => ({
      id: 's:' + section.id, title: section.label, slug: section.id,
      badge: 'Settings', icon: section.icon, detail: section.description,
      run: () => openSettings(section.id)
    }))
  },
  { id: 'a:details', slug: 'details', title: 'Toggle details', hint: modKey + '⌥B', icon: PanelRight,
    detail: 'Show or hide bot information', run: () => useUi.setState(s => ({ detailsOpen: !s.detailsOpen })) },
  { id: 'a:sidebar', slug: 'sidebar', title: 'Toggle compact sidebar', hint: modKey + 'B', icon: PanelLeft,
    detail: 'Change how much space the sidebar uses', run: () => useUi.setState(s => ({ compactSidebar: !s.compactSidebar })) })
  return [...items, ...marketplaceCommands(resources)]
}
