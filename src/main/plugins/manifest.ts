import { z } from 'zod'
import { DIRECT_APPS, COMPOSIO_URL, COMPOSIO_PLUGIN } from '@shared/direct-apps'
import type { PluginCatalogEntry, PluginManifest } from '@shared/plugins'

const slug = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase names with digits and dashes').max(40)
const text = (max: number) => z.string().trim().min(1).max(max)
const connector = z.object({
  name: slug,
  transport: z.enum(['stdio', 'http', 'sse']),
  command: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/, 'Commands must be executable names, not paths or shell expressions').max(100).optional(),
  args: z.array(z.string().max(2000)).max(50).optional(),
  url: z.string().max(2000).optional(),
  authMode: z.literal('oauth').optional()
}).strict().superRefine((value, ctx) => {
  if (value.authMode && value.transport !== 'http') {
    ctx.addIssue({ code: 'custom', message: 'Browser sign-in requires an HTTPS MCP server' })
  }
  if (value.transport === 'stdio') {
    if (!value.command || value.url) ctx.addIssue({ code: 'custom', message: 'A command connector needs command and cannot have url' })
    for (const arg of value.args ?? []) {
      if (arg.includes('\0') || /(^|[\\/])\.\.([\\/]|$)/.test(arg) || /^[A-Za-z]:|^[/\\]|^~[\\/]/.test(arg)) {
        ctx.addIssue({ code: 'custom', message: 'Bundle arguments cannot contain absolute paths or traversal' })
      }
    }
  } else {
    if (value.command || value.args) ctx.addIssue({ code: 'custom', message: 'URL connectors cannot contain command or args' })
    try {
      const url = new URL(value.url ?? '')
      if (value.authMode && url.protocol !== 'https:') ctx.addIssue({ code: 'custom', message: 'Browser sign-in requires an HTTPS MCP server' })
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash || url.search) throw new Error()
      if (/(^|[\\/])\.\.([\\/]|$)/.test(decodeURIComponent(value.url ?? ''))) throw new Error()
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Use an HTTP(S) URL without credentials, query, fragment or traversal' })
    }
  }
})
const schema = z.object({
  schemaVersion: z.literal(1), id: slug,
  version: z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/, 'Versions use major.minor.patch'),
  name: text(100), description: text(1000),
  connectors: z.array(connector).max(20).default([]),
  skills: z.array(z.object({ name: slug, description: text(1000), body: text(256_000) }).strict()).max(30).default([])
}).strict()

export function parsePluginManifest(input: string): PluginManifest {
  if (typeof input !== 'string' || Buffer.byteLength(input, 'utf8') > 2_000_000) throw new Error('Bundle manifests must be JSON under 2 MB')
  let raw: unknown
  try { raw = JSON.parse(input) } catch { throw new Error('The bundle manifest is not valid JSON') }
  const result = schema.safeParse(raw)
  if (!result.success) throw new Error(`Invalid bundle manifest: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`)
  const manifest = result.data
  if (!manifest.connectors.length && !manifest.skills.length) throw new Error('A bundle needs at least one connector or skill')
  for (const list of [manifest.connectors, manifest.skills]) {
    if (new Set(list.map((r) => r.name)).size !== list.length) throw new Error('Resource names must be unique within a bundle')
  }
  if (manifest.connectors.some((c) => `${manifest.id}-${c.name}`.length > 64)) throw new Error('Combined bundle and connector names must be at most 64 characters')
  return manifest
}

export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number), right = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i]! - right[i]!
  return 0
}

/** Scope declarations are derived, never accepted from an untrusted permission grant. */
export function pluginPermissions(manifest: PluginManifest): string[] {
  return [...new Set([
    ...manifest.connectors.map((c) => c.transport === 'stdio' ? `Run local command: ${c.command} ${JSON.stringify(c.args ?? [])}` : `Connect to: ${c.url}`),
    ...(manifest.skills.length ? ['Add skill instructions to the local library'] : [])
  ])].sort()
}

function appPlugin(appId: string, name: string, description: string, skill: string, instructions: string): PluginCatalogEntry {
  const app = DIRECT_APPS.find(item => item.id === appId)!
  const id = appId + '-tools'
  return {
    id, name, description,
    manifest: {
      schemaVersion: 1, id, name, description, version: '1.0.0',
      connectors: [{ name: appId, transport: 'http', url: app.endpoint, ...(app.oauth && { authMode: 'oauth' as const }) }],
      skills: [{ name: skill, description, body: instructions }]
    }
  }
}

/** Independently authored examples shipped with the app; no remote catalog is contacted. */
export const PLUGIN_CATALOG: PluginCatalogEntry[] = [{
  id: 'review-notes', name: 'Review notes', description: 'A local skill for turning selected notes into a review checklist.',
  manifest: {
    schemaVersion: 1, id: 'review-notes', version: '1.0.0', name: 'Review notes',
    description: 'Turn selected notes into a concise review checklist. No connector or account is needed.',
    connectors: [], skills: [{ name: 'review-checklist', description: 'Use when the user wants a review checklist from notes they selected.',
      body: 'Read only the notes the user selected. List the intended outcome, decisions already made, open questions, and checks needed before acceptance. Keep facts separate from suggestions. Cite the supplied note for each factual claim. Ask before accessing another source or taking an external action.' }]
  }
}, {
  id: COMPOSIO_PLUGIN, name: 'Composio', description: 'Connect work apps and review access for each account.',
  manifest: {
    schemaVersion: 1, id: COMPOSIO_PLUGIN, version: '1.0.0', name: 'Composio',
    description: 'Sign in to Composio, then authorize each app separately. Review connector access for each bot.',
    connectors: [{ name: 'connect', transport: 'http', url: COMPOSIO_URL, authMode: 'oauth' }],
    skills: []
  }
}, appPlugin('microsoft-learn', 'Microsoft Learn research', 'Find Microsoft guidance and cite the original documentation.', 'research-microsoft-docs',
  'Search the connected Microsoft Learn documentation for the stated product and version. Read the most relevant sections and return the steps with links to their original pages. Identify gaps rather than guessing.'),
appPlugin('linear', 'Linear project brief', 'Turn issues in a selected Linear project into a short progress update.', 'summarize-linear-project',
  'Ask which Linear project or team to review. Read the relevant issues and cite their links. Summarize completions, blockers and next owners. Draft the update in chat and ask before changing an issue.'),
appPlugin('notion', 'Notion meeting brief', 'Prepare a meeting brief from the Notion pages you choose.', 'prepare-notion-brief',
  'Ask for a page or a bounded topic. Read only the selected workspace pages. Separate confirmed decisions from open questions and link to the sources. Return the draft in chat and ask before writing to a page.')]
