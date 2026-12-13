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
export interface PluginResource {
  kind: 'connector' | 'skill'
  name: string
  state: 'unchanged' | 'changed' | 'missing'
}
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
export interface PluginPreview {
  token: string
  id: string
  name: string
  version: string
  previousVersion?: string
  action: PluginAction
  resources: Array<{ kind: 'connector' | 'skill'; name: string; change: 'add' | 'replace' | 'remove' | 'preserve' | 'enable' | 'disable'; detail: string; originalBody?: string; modifiedBody?: string }>
  permissions: string[]
  warnings: string[]
  conflicts: string[]
}
export interface PluginApplyResult {
  id: string
  action: PluginAction
  preserved: string[]
}
export interface PluginCatalogEntry { id: string; name: string; description: string; manifest: PluginManifest }
export interface PluginInvoke {
  'plugins:list': { req: void; res: InstalledPlugin[] }
  'plugins:catalog': { req: void; res: PluginCatalogEntry[] }
  'plugins:preview': { req: { manifest: string }; res: PluginPreview }
  'plugins:preview-action': { req: { id: string; action: 'remove' | 'activate' | 'deactivate' }; res: PluginPreview }
  'plugins:apply': { req: { token: string }; res: PluginApplyResult }
}
export const PLUGIN_CHANNELS = ['plugins:list', 'plugins:catalog', 'plugins:preview', 'plugins:preview-action', 'plugins:apply'] as const
