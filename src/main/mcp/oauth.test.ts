import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { McpServerConfig } from '@shared/domain'
import { createConnectorOAuth, validateOAuthUrl } from './oauth'
import { defaultConnector } from './host'

const servers: Server[] = []
const managers: ReturnType<typeof createConnectorOAuth>[] = []
afterEach(async () => {
  for (const manager of managers.splice(0)) manager.shutdown()
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
    server.closeAllConnections(); server.close(() => resolve())
  })))
})
const until = async (condition: () => boolean) => {
  for (let i = 0; i < 250 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(condition()).toBe(true)
}

async function fixture() {
  let origin = '', challenge = '', issued = 0, refreshes = 0
  let metadataReads = 0, tokenPath = '/token', unexpectedTokenCalls = 0
  let tokenDelay = 0
  let failBrowser = false
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', origin).pathname
    const body = await new Promise<string>((resolve) => {
      let text = ''; req.on('data', (chunk) => { text += String(chunk) }); req.on('end', () => resolve(text))
    })
    const send = (status: number, data?: unknown) => {
      res.statusCode = status
      if (data === undefined) res.end()
      else { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)) }
    }
    if (path.startsWith('/.well-known/oauth-protected-resource')) return send(200, { resource: `${origin}/mcp`, authorization_servers: [origin] })
    if (path === '/.well-known/oauth-authorization-server') { metadataReads++; return send(200, {
      issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}${tokenPath}`, registration_endpoint: `${origin}/register`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256']
    }) }
    if (path === '/register') return send(201, { ...JSON.parse(body), client_id: 'fictional-public-client' })
    if (path === '/changed-token') { unexpectedTokenCalls++; return send(400, { error: 'wrong_endpoint' }) }
    if (path === '/token') {
      const params = new URLSearchParams(body)
      if (params.get('grant_type') === 'refresh_token') {
        if (params.get('refresh_token') !== 'fictional-refresh-token') return send(400, { error: 'invalid_grant' })
        refreshes++
      } else {
        if (params.get('code') !== 'fictional-code' || createHash('sha256').update(params.get('code_verifier') ?? '').digest('base64url') !== challenge) return send(400, { error: 'invalid_grant' })
      }
      if (tokenDelay) await new Promise((resolve) => setTimeout(resolve, tokenDelay))
      issued++
      return send(200, { access_token: `fictional-access-${issued}`, refresh_token: 'fictional-refresh-token', token_type: 'Bearer', expires_in: 3600 })
    }
    if (path === '/mcp') {
      if (req.headers.authorization !== `Bearer fictional-access-${issued}` || !issued) {
        res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`)
        return send(401, { error: 'unauthorized' })
      }
      if (req.method !== 'POST') return send(405)
      const rpc = JSON.parse(body)
      if (!('id' in rpc)) return send(202)
      const result = rpc.method === 'initialize'
        ? { protocolVersion: '2025-03-26', serverInfo: { name: 'fictional-oauth-app', version: '1' }, capabilities: { tools: {} } }
        : rpc.method === 'tools/list' ? { tools: [{ name: 'read_example', description: 'Read a fictional record', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'fictional result' }] }
      return send(200, { jsonrpc: '2.0', id: rpc.id, result })
    }
    send(404)
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No fixture address')
  origin = `http://127.0.0.1:${address.port}`
  const config: McpServerConfig = { id: 'fixture-app', name: 'Fictional app', transport: 'http', url: `${origin}/mcp`, authMode: 'oauth', enabled: true, disabledTools: [], customInstructions: '', createdAt: 1, updatedAt: 1 }
  const values = new Map<string, string>()
  const opened: URL[] = []
  const authorized = vi.fn(async () => {})
  const changed = vi.fn()
  const secrets = { getConnectorAuth: (id: string) => values.get(id), setConnectorAuth: (id: string, value: string | null) => { if (value === null) values.delete(id); else values.set(id, value) } }
  const make = (extra = {}) => {
    const manager = createConnectorOAuth({ secrets, authorized, changed, allowLoopbackForTests: true,
      openExternal: async (value) => { const url = new URL(value); challenge = url.searchParams.get('code_challenge') ?? ''; opened.push(url); if (failBrowser) throw new Error('Fictional browser launch failure') }, ...extra })
    managers.push(manager)
    return manager
  }
  const callback = (url: URL, state = url.searchParams.get('state')!) => {
    const target = new URL(url.searchParams.get('redirect_uri')!)
    target.searchParams.set('code', 'fictional-code'); target.searchParams.set('state', state)
    return target
  }
  return { config, values, opened, authorized, changed, make, callback, expire: () => { issued++ }, refreshes: () => refreshes, delayToken: (ms: number) => { tokenDelay = ms },
    metadataReads: () => metadataReads, unexpectedTokenCalls: () => unexpectedTokenCalls, changeMetadata: () => { tokenPath = '/changed-token' }, failBrowser: () => { failBrowser = true } }
}

describe('MCP browser authorization', () => {
  it('accepts only public HTTPS URLs, with an explicit fixture-only loopback override', () => {
    expect(validateOAuthUrl('https://connect.composio.dev/mcp').hostname).toBe('connect.composio.dev')
    for (const url of ['http://example.com/mcp', 'https://user:password@example.com/mcp', 'https://example.com/mcp#token', 'https://127.0.0.1/mcp', 'https://10.1.2.3/mcp', 'https://host.local/mcp', 'file:///tmp/mcp']) expect(() => validateOAuthUrl(url)).toThrow()
    expect(validateOAuthUrl('http://127.0.0.1:9000/mcp', true).port).toBe('9000')
  })

  it('requires an explicit sign-in, validates state and PKCE, and connects a real HTTP MCP client', async () => {
    const f = await fixture(), manager = f.make()
    expect(manager.status(f.config).state).toBe('not-connected')
    expect(() => manager.provider(f.config)).toThrow(/Sign in/)
    expect(f.opened).toHaveLength(0)
    expect((await manager.authorize(f.config)).state).toBe('connecting')
    const url = f.opened[0]!
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(new URL(url.searchParams.get('redirect_uri')!).hostname).toBe('127.0.0.1')
    expect((await fetch(f.callback(url, 'wrong-state'))).status).toBe(400)
    expect((await fetch(f.callback(url, 'é'.repeat(64)))).status).toBe(400)
    expect(f.values.size).toBe(0)
    expect((await fetch(f.callback(url))).status).toBe(200)
    await until(() => manager.status(f.config).state === 'signed-in')
    expect(f.authorized).toHaveBeenCalledWith(f.config.id)
    expect(JSON.stringify(manager.status(f.config))).not.toContain('fictional-access')
    const connection = await defaultConnector(f.config, () => new Client({ name: 'test', version: '1' }), { provider: manager.provider(f.config), fetch: manager.fetch })
    expect((await connection.client.listTools()).tools[0]?.name).toBe('read_example')
    const metadataReads = f.metadataReads()
    f.changeMetadata()
    f.expire()
    expect((await connection.client.listTools()).tools[0]?.name).toBe('read_example')
    expect(f.refreshes()).toBe(1)
    expect(f.metadataReads()).toBe(metadataReads)
    expect(f.unexpectedTokenCalls()).toBe(0)
    expect(f.opened).toHaveLength(1)
    await connection.client.close()
  })

  it('cancels callbacks, refuses replay and binds saved authorization to the exact connector ID and URL', async () => {
    const f = await fixture(), manager = f.make()
    await manager.authorize(f.config)
    const abandoned = f.callback(f.opened[0]!)
    manager.cancel(f.config.id)
    await expect(fetch(abandoned)).rejects.toThrow()
    expect(manager.status(f.config).state).toBe('not-connected')
    await manager.authorize(f.config)
    await fetch(f.callback(f.opened[1]!))
    await until(() => manager.status(f.config).state === 'signed-in')
    await expect(fetch(f.callback(f.opened[1]!))).rejects.toThrow()
    expect(manager.status({ ...f.config, id: 'another-user-connector' }).state).toBe('not-connected')
    expect(manager.status({ ...f.config, url: `${f.config.url}/changed` }).state).toBe('not-connected')
    const reloaded = f.make()
    expect(reloaded.status(f.config).state).toBe('signed-in')
    reloaded.forget(f.config.id)
    expect(f.values.size).toBe(0)
    expect(reloaded.status(f.config).state).toBe('not-connected')
  })

  it('keeps existing tools and token refresh working after cancelled or failed reauthorization', async () => {
    const f = await fixture(), manager = f.make()
    await manager.authorize(f.config)
    await fetch(f.callback(f.opened[0]!))
    await until(() => manager.status(f.config).state === 'signed-in')
    const connection = await defaultConnector(f.config, () => new Client({ name: 'test', version: '1' }), { provider: manager.provider(f.config), fetch: manager.fetch })
    await manager.authorize(f.config)
    manager.cancel(f.config.id)
    expect((await connection.client.listTools()).tools[0]?.name).toBe('read_example')
    f.failBrowser()
    expect((await manager.authorize(f.config)).state).toBe('error')
    f.expire()
    expect((await connection.client.listTools()).tools[0]?.name).toBe('read_example')
    expect(f.refreshes()).toBe(1)
    await connection.client.close()
  })

  it('prevents old providers from overwriting a successful new sign-in or restoring a disconnected account', async () => {
    const f = await fixture(), manager = f.make()
    await manager.authorize(f.config)
    await fetch(f.callback(f.opened[0]!))
    await until(() => manager.status(f.config).state === 'signed-in')
    const oldProvider = manager.provider(f.config)
    await manager.authorize(f.config)
    await fetch(f.callback(f.opened[1]!))
    await until(() => manager.status(f.config).state === 'signed-in')
    const saved = f.values.get(f.config.id)
    expect(() => oldProvider.saveTokens({ access_token: 'fictional-stale-refresh', token_type: 'Bearer' })).toThrow(/cancelled/)
    expect(f.values.get(f.config.id)).toBe(saved)
    const currentProvider = manager.provider(f.config)
    manager.forget(f.config.id)
    expect(() => currentProvider.saveTokens({ access_token: 'fictional-disconnected', token_type: 'Bearer' })).toThrow(/cancelled/)
    expect(f.values.size).toBe(0)
  })

  it('does not save credentials after cancellation during token exchange', async () => {
    const f = await fixture(), manager = f.make()
    f.delayToken(100)
    await manager.authorize(f.config)
    await fetch(f.callback(f.opened[0]!))
    manager.cancel(f.config.id)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(f.values.size).toBe(0)
    expect(f.authorized).not.toHaveBeenCalled()
  })

  it('cleans up a flow cancelled while the loopback listener is still binding', async () => {
    const f = await fixture(), manager = f.make()
    const signingIn = manager.authorize(f.config)
    manager.cancel(f.config.id)
    expect((await signingIn).state).toBe('not-connected')
    expect(f.opened).toHaveLength(0)
    expect(f.values.size).toBe(0)
    // A new attempt must work rather than leave a stale connecting state behind.
    expect((await manager.authorize(f.config)).state).toBe('connecting')
    manager.cancel(f.config.id)
  })

  it('shuts down a sign-in that is still binding its loopback listener', async () => {
    const f = await fixture(), manager = f.make()
    const signingIn = manager.authorize(f.config)
    manager.shutdown()
    expect((await signingIn).state).toBe('not-connected')
    expect(f.opened).toHaveLength(0)
    expect(f.values.size).toBe(0)
    await expect(manager.authorize(f.config)).rejects.toThrow(/closing/)
  })

  it('fails closed if the operating-system credential vault cannot save the account', async () => {
    const f = await fixture(), manager = f.make({ secrets: { getConnectorAuth: () => undefined, setConnectorAuth: () => { throw new Error('Encryption unavailable') } } })
    await manager.authorize(f.config)
    await fetch(f.callback(f.opened[0]!))
    await until(() => manager.status(f.config).state === 'error')
    expect(f.authorized).not.toHaveBeenCalled()
    expect(f.values.size).toBe(0)
  })

  it('cleans up expired flows and hides upstream error details', async () => {
    const f = await fixture(), manager = f.make({ timeoutMs: 100 })
    await manager.authorize(f.config)
    await until(() => manager.status(f.config).state === 'error')
    expect(manager.status(f.config).message).toMatch(/timed out/)
    await expect(fetch(f.callback(f.opened[0]!))).rejects.toThrow()
    const failed = f.make({ openExternal: async () => { throw new Error('sensitive-code-do-not-echo') } })
    expect(await failed.authorize(f.config)).toMatchObject({ state: 'error' })
    expect(JSON.stringify(failed.status(f.config))).not.toContain('sensitive-code')
  })
})
