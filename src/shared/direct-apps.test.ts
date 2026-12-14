import { describe, expect, it } from 'vitest'
import { DIRECT_APPS, directAppFor, directConfig, savedGitHubAccess } from './direct-apps'
import type { McpServerConfig } from './domain'

describe('direct application identity', () => {
  it('starts Stripe and Google Docs disabled with separate authentication methods', () => {
    const stripe = DIRECT_APPS.find(item => item.id === 'stripe')!
    const docs = DIRECT_APPS.find(item => item.id === 'google-docs')!
    expect(directConfig(stripe)).toMatchObject({ enabled: false, url: 'https://mcp.stripe.com', authMode: 'oauth' })
    expect(directConfig(stripe).headers).toBeUndefined()
    expect(directConfig(docs)).toMatchObject({ enabled: false, url: 'https://docsmcp.googleapis.com/mcp/v1',
      headers: { Authorization: 'Bearer ${GOOGLE_WORKSPACE_ACCESS_TOKEN}' } })
  })

  it('recognizes every built-in endpoint independently of the local display name', () => {
    for (const app of DIRECT_APPS) {
      const settings = { ...directConfig(app), name: 'My workspace connection' }
      expect(directAppFor(settings)?.id).toBe(app.id)
      expect(settings.enabled).toBe(false)
      expect(settings.authMode).toBe(app.oauth ? 'oauth' : 'none')
      const expectedHeaders = app.tokenVariable ? { Authorization: 'Bearer ${' + app.tokenVariable + '}' } : undefined
      expect(settings.headers).toEqual(app.id === 'github' ? { ...expectedHeaders, 'X-MCP-Readonly': 'true' } : expectedHeaders)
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

describe('saved GitHub access', () => {
  it.each(['true', ' TRUE ', '1', 'yes'])('recognizes the literal read-only setting %j', value => {
    expect(savedGitHubAccess({ 'x-mcp-readonly': value })).toBe('read-only')
  })
  it.each(['', 'false', ' F ', 'NO', 'n', '0', 'OFF'])('recognizes a disabled read-only header %j', value => {
    expect(savedGitHubAccess({ 'X-MCP-Readonly': value })).toBe('token')
  })
  it('leaves ambiguous settings for inspection without resolving the environment', () => {
    expect(savedGitHubAccess(undefined)).toBe('token')
    expect(savedGitHubAccess({ Authorization: 'Bearer ${TEST_TOKEN}' })).toBe('token')
    expect(savedGitHubAccess({ 'X-MCP-Readonly': '${TEST_MODE}' })).toBe('custom')
    expect(savedGitHubAccess({ 'X-MCP-Readonly': 'true', 'x-mcp-readonly': 'false' })).toBe('custom')
  })
})
