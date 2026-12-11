import { describe, expect, it } from 'vitest'
import { DIRECT_APPS, directAppFor, directConfig } from './direct-apps'
import type { McpServerConfig } from './domain'

describe('direct application identity', () => {
  it('recognizes every built-in endpoint independently of the local display name', () => {
    for (const app of DIRECT_APPS) {
      const settings = { ...directConfig(app), name: 'My workspace connection' }
      expect(directAppFor(settings)?.id).toBe(app.id)
      expect(settings.enabled).toBe(false)
      expect(settings.authMode).toBe(app.oauth ? 'oauth' : 'none')
      expect(settings.headers).toEqual(app.tokenVariable ? { Authorization: 'Bearer ${' + app.tokenVariable + '}' } : undefined)
    }
  })

  it('recognizes equivalent HTTPS host capitalization, default port and a single trailing slash', () => {
    expect(directAppFor({ transport: 'http', url: 'https://MCP.NOTION.COM:443/mcp/' })?.id).toBe('notion')
    expect(directAppFor({ transport: 'http', url: 'https://api.githubcopilot.com/mcp' })?.id).toBe('github')
  })

  it.each([
    ['https://mcp.notion.com/other', 'http'],
    ['https://mcp.notion.com:8443/mcp', 'http'],
    ['http://mcp.notion.com/mcp', 'http'],
    ['https://example.org/mcp', 'http'],
    ['https://mcp.notion.com/mcp?workspace=sample', 'http'],
    ['https://mcp.notion.com/mcp#docs', 'http'],
    ['https://mcp.notion.com/mcp', 'sse'],
    ['https://mcp.notion.com/mcp', 'stdio'],
    ['https://127.0.0.1:3845/mcp', 'http'],
    ['not a URL', 'http']
  ] as const)('keeps %s on %s a custom connection', (url, transport) => {
    const row: Pick<McpServerConfig, 'name' | 'transport' | 'url'> = { name: 'Notion', transport, url }
    expect(directAppFor(row)).toBeUndefined()
  })
})
