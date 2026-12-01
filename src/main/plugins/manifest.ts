import { z } from 'zod'
import type { PluginCatalogEntry, PluginManifest } from '@shared/plugins'

const slug = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase names with digits and dashes').max(40)
const text = (max: number) => z.string().trim().min(1).max(max)
const connector = z.object({
  name: slug,
  transport: z.enum(['stdio', 'http', 'sse']),
  command: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/, 'Commands must be executable names, not paths or shell expressions').max(100).optional(),
  args: z.array(z.string().max(2000)).max(50).optional(),
  url: z.string().max(2000).optional()
}).strict().superRefine((value, ctx) => {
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

/** Independently authored examples shipped with the app; no remote catalog is contacted. */
export const PLUGIN_CATALOG: PluginCatalogEntry[] = [{
  id: 'review-notes', name: 'Review notes', description: 'A local skill for turning selected notes into a review checklist.',
  manifest: {
    schemaVersion: 1, id: 'review-notes', version: '1.0.0', name: 'Review notes',
    description: 'Turn selected notes into a concise review checklist. No connector or account is needed.',
    connectors: [], skills: [{ name: 'review-checklist', description: 'Use when the user wants a review checklist from notes they selected.',
      body: 'Read only the notes the user selected. List the intended outcome, decisions already made, open questions, and checks needed before acceptance. Keep facts separate from suggestions. Cite the supplied note for each factual claim. Ask before accessing another source or taking an external action.' }]
  }
}]
