import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpServerConfig } from '@shared/domain'
import { DIRECT_APPS, directConfig } from '@shared/direct-apps'
import { defaultConnector, expandedHeaders } from './host'

afterEach(() => vi.unstubAllEnvs())

describe('authorization headers for remote connectors', () => {
  it('checks the configured environment variable at connection time without changing the persisted template', () => {
    const github = DIRECT_APPS.find(app => app.id === 'github')!
    vi.stubEnv(github.tokenVariable!, undefined)
    const settings = directConfig(github)
    expect(() => expandedHeaders(settings)).toThrow(/access token is missing/i)
    vi.stubEnv(github.tokenVariable!, 'synthetic-test-value')
    expect(expandedHeaders(settings)).toEqual({ Authorization: 'Bearer synthetic-test-value' })
    expect(settings.headers?.Authorization).toBe('Bearer ${GITHUB_MCP_TOKEN}')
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
