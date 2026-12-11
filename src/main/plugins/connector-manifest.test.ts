import { describe, expect, it } from 'vitest'
import { parsePluginManifest, PLUGIN_CATALOG } from './manifest'

const manifest = (connector: Record<string, unknown>) => JSON.stringify({
  schemaVersion: 1, id: 'sample-team', version: '1.0.0', name: 'Sample team', description: 'Local test bundle',
  connectors: [{ name: 'work', ...connector }]
})

describe('connector declaration in a plugin manifest', () => {
  it('keeps custom HTTPS OAuth a declarative opt-in, including privately administered providers', () => {
    const connector = { transport: 'http', url: 'https://workspace.example.org/team/mcp', authMode: 'oauth' }
    expect(parsePluginManifest(manifest(connector)).connectors).toEqual([{ name: 'work', ...connector }])
    const saved = PLUGIN_CATALOG.flatMap(item => parsePluginManifest(JSON.stringify(item.manifest)).connectors)
    expect(saved).toContainEqual(expect.objectContaining({ url: 'https://mcp.notion.com/mcp', authMode: 'oauth' }))
    expect(saved).toContainEqual(expect.objectContaining({ url: 'https://mcp.linear.app/mcp', authMode: 'oauth' }))
  })

  it('accepts case-insensitive HTTPS schemes for a custom browser sign-in endpoint', () => {
    const settings = { transport: 'http', url: 'HTTPS://workspace.example.org/team/mcp', authMode: 'oauth' }
    const [connector] = parsePluginManifest(manifest(settings)).connectors
    expect(new URL(connector!.url!).protocol).toBe('https:')
    expect(connector?.authMode).toBe('oauth')
  })

  it.each([
    { transport: 'sse', url: 'https://workspace.example.org/events', authMode: 'oauth' },
    { transport: 'http', url: 'http://workspace.example.org/mcp', authMode: 'oauth' },
    { transport: 'stdio', command: 'sample-server', authMode: 'oauth' },
    { transport: 'http', url: 'https://workspace.example.org/mcp', authMode: 'automatic' },
    { transport: 'http', url: 'https://workspace.example.org/mcp', authMode: 'oauth', enabled: true },
    { transport: 'http', url: 'https://workspace.example.org/mcp', authMode: 'oauth', headers: { Authorization: 'example-value' } }
  ])('rejects authentication or grants outside the manifest contract ($transport $authMode)', connector => {
    expect(() => parsePluginManifest(manifest(connector))).toThrow(/invalid bundle manifest/i)
  })

  it.each([
    { transport: 'stdio', command: 'sample-server', args: ['serve'] },
    { transport: 'http', url: 'http://127.0.0.1:3845/mcp' },
    { transport: 'sse', url: 'https://workspace.example.org/events' }
  ])('retains previously supported $transport manifests without assigning authentication', connector => {
    expect(parsePluginManifest(manifest(connector)).connectors).toEqual([{ name: 'work', ...connector }])
  })
})
