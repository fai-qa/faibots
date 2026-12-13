import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpServerConfig } from '@shared/domain'
import { DIRECT_APPS, directConfig } from '@shared/direct-apps'
import { defaultConnector, expandedHeaders } from './host'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('authorization headers for remote connectors', () => {
  it('checks the configured environment variable at connection time without changing the persisted template', () => {
    const github = DIRECT_APPS.find(app => app.id === 'github')!
    vi.stubEnv(github.tokenVariable!, undefined)
    const settings = directConfig(github)
    expect(() => expandedHeaders(settings)).toThrow(/access token is missing/i)
    vi.stubEnv(github.tokenVariable!, 'synthetic-test-value')
    expect(expandedHeaders(settings)).toEqual({ Authorization: 'Bearer synthetic-test-value', 'X-MCP-Readonly': 'true' })
    expect(settings.headers?.Authorization).toBe('Bearer ${GITHUB_MCP_TOKEN}')
    expect(expandedHeaders(directConfig(github, 'token'))).toEqual({ Authorization: 'Bearer synthetic-test-value' })
  })

  it.each(['read-only', 'token'] as const)('sends the %s setting on the SDK tools/list request', async mode => {
    const fixtureUrl = 'http://127.0.0.1:1/synthetic-github'
    const requests: { method: string; headers: Headers }[] = []
    vi.stubEnv('GITHUB_MCP_TOKEN', 'fixture-only-token')
    vi.stubGlobal('fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const request = new Request(input, init)
      expect(request.url).toBe(fixtureUrl)
      if (request.method === 'GET') return new Response(null, { status: 405 })
      const rpc = await request.json() as { method: string; id?: number; params?: { protocolVersion: string } }
      requests.push({ method: rpc.method, headers: request.headers })
      if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 })
      const result = rpc.method === 'initialize'
        ? { protocolVersion: rpc.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
        : { tools: [{ name: 'fixture_lookup', inputSchema: { type: 'object' } }] }
      return Response.json({ jsonrpc: '2.0', id: rpc.id, result })
    })
    const github = DIRECT_APPS.find(app => app.id === 'github')!
    const config = { ...directConfig(github, mode), id: 'fixture', url: fixtureUrl, createdAt: 0, updatedAt: 0 }
    const { client } = await defaultConnector(config, () => new Client({ name: 'fixture-client', version: '1' }))
    try {
      const discovery = await client.listTools()
      expect(discovery.tools.map(tool => tool.name)).toEqual(['fixture_lookup'])
      expect(requests.map(request => request.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list'])
      const headers = requests.find(request => request.method === 'tools/list')!.headers
      expect(headers.get('authorization')).toBe('Bearer fixture-only-token')
      expect(headers.get('x-mcp-readonly')).toBe(mode === 'read-only' ? 'true' : null)
    } finally {
      await client.close()
    }
  })

  it.each(['http', 'sse'] as const)('never starts the %s client when the bearer token is absent', async transport => {
    vi.stubEnv('FAIBOTS_TEST_MCP_EMPTY', '  ')
    const config: McpServerConfig = {
      id: 'synthetic', name: 'Test workspace', transport, url: 'https://workspace.example.org/mcp',
      headers: { aUtHoRiZaTiOn: 'bearer ${FAIBOTS_TEST_MCP_EMPTY}' }, enabled: false, disabledTools: [], customInstructions: '', createdAt: 0, updatedAt: 0
    }
    const makeClient = vi.fn(() => { throw new Error('Client should not be created for an empty token') })
    await expect(defaultConnector(config, makeClient)).rejects.toThrow(/access token is missing/i)
    expect(makeClient).not.toHaveBeenCalled()
  })

  it('preserves headerless connections, alternate auth schemes, custom headers and existing env expansions', () => {
    vi.stubEnv('FAIBOTS_TEST_MCP_TEAM', 'operations')
    vi.stubEnv('FAIBOTS_TEST_MCP_OPTIONAL', undefined)
    expect(expandedHeaders({})).toEqual({})
    expect(expandedHeaders({ headers: {
      Authorization: 'Basic synthetic-value', 'X-Team': '${env:FAIBOTS_TEST_MCP_TEAM}',
      'X-Region': '${FAIBOTS_TEST_MCP_OPTIONAL:-sample}', 'X-Optional': '${FAIBOTS_TEST_MCP_OPTIONAL}'
    } })).toEqual({ Authorization: 'Basic synthetic-value', 'X-Team': 'operations', 'X-Region': 'sample', 'X-Optional': '' })
  })
})
