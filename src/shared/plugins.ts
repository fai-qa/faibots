import type { AppSettings, Bot } from './domain'
import { botInactive } from './bot-availability'
import { activePermissionPreset } from './permission-presets'

/** Local, declarative bundles. Manifests contain no executable hooks or credentials. */
export interface PluginManifest {
  schemaVersion: 1
  id: string
  version: string
  name: string
  description: string
  connectors: Array<{
    name: string
    transport: 'stdio' | 'http' | 'sse'
    command?: string
    args?: string[]
    url?: string
    authMode?: 'oauth'
  }>
  skills: Array<{ name: string; description: string; body: string }>
}

export type PluginAction = 'install' | 'update' | 'remove' | 'activate' | 'deactivate'
export type PluginResource = {
  name: string
  state: 'unchanged' | 'changed' | 'missing'
} & ({ kind: 'connector'; serverId: string } | { kind: 'skill' })
export interface InstalledPlugin {
  id: string
  name: string
  version: string
  description: string
  active: boolean
  installedAt: number
  updatedAt: number
  resources: PluginResource[]
}
/** Passive navigation data. A full review inspects files and checks for conflicts. */
export interface PluginSummary {
  id: string
  name: string
  version: string
  description: string
  active: boolean
  resources: Array<{ kind: 'skill' | 'connector'; name: string; serverId?: string }>
}
export interface PluginPreview {
  token: string
  id: string
  name: string
  version: string
  previousVersion?: string
  action: PluginAction
  resources: Array<{ kind: 'connector' | 'skill'; name: string; change: 'add' | 'replace' | 'remove' | 'preserve' | 'enable' | 'disable'; detail: string; originalBody?: string; modifiedBody?: string; serverId?: string }>
  grants?: ReturnType<typeof activationGrants>
  permissions: string[]
  warnings: string[]
  conflicts: string[]
}
export interface BundleOwner { id: string; name: string }

/** Turning off the wildcard alone can leave individual grants in place. Only
 * the saved connector IDs determine which bots are affected, never a name. */
export function activationGrants(resources: PluginPreview['resources'], bots: Bot[], settings: AppSettings) {
  const servers = resources.flatMap(r => r.kind === 'connector' && r.change === 'enable' && r.serverId
    ? [{ id: r.serverId, name: r.name }] : [])
  return bots.flatMap(bot => {
    const ids = bot.mcpServerIds
    const connectors = ids === 'all' ? servers : servers.filter(server => ids.includes(server.id))
    return connectors.length ? [{
      id: bot.id, name: bot.name, handle: bot.handle, all: ids === 'all', connectors,
      inactive: botInactive(bot) ? bot.availability : undefined, preset: activePermissionPreset(settings, bot.id)
    }] : []
  })
}
export interface PluginApplyResult {
  id: string
  action: PluginAction
  preserved: string[]
}
export interface PluginCatalogEntry { id: string; name: string; description: string; manifest: PluginManifest }
export interface PluginInvoke {
  'plugins:directory': { req: void; res: PluginSummary[] }
  'plugins:list': { req: void; res: InstalledPlugin[] }
  'plugins:catalog': { req: void; res: PluginCatalogEntry[] }
  'plugins:preview': { req: { manifest: string }; res: PluginPreview }
  'plugins:preview-action': { req: { id: string; action: 'remove' | 'activate' | 'deactivate' }; res: PluginPreview }
  'plugins:apply': { req: { token: string }; res: PluginApplyResult }
}
export const PLUGIN_CHANNELS = ['plugins:directory', 'plugins:list', 'plugins:catalog', 'plugins:preview', 'plugins:preview-action', 'plugins:apply'] as const
