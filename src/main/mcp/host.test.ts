import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { McpServerConfig } from '@shared/domain'
import type { ConnectorAuthStatus } from '@shared/connector-auth'
import type { ToolContext } from '../contracts'
import { createToolRegistry } from '../tools/registry'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { convertCallResult, createMcpHost, mcpToolName, type Connector, type PlatformMcpHost } from './host'
import type { McpServerInput } from './config-import'

/** A tiny in-process MCP server; tools can change at runtime. */
function fakeServer(initial: { name: string; description?: string }[], instructions?: string) {
  let tools = initial
  const server = new Server({ name: 'fake', version: '1' }, { capabilities: { tools: { listChanged: true } }, instructions })
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({ ...t, inputSchema: { type: 'object' as const, properties: { q: { type: 'string' } } } }))
  }))
  server.setRequestHandler(CallToolRequestSchema, async (req) => ({
    content: [{ type: 'text' as const, text: `${req.params.name}:${JSON.stringify(req.params.arguments)}` }]
  }))
  return {
    server,
    setTools: async (next: typeof initial) => {
      tools = next
      await server.sendToolListChanged()
    }
  }
}

const stdio = (name: string, extra: Partial<McpServerInput> = {}): McpServerInput => ({
  name, transport: 'stdio', command: 'fake', args: [], env: {}, enabled: true, disabledTools: [], customInstructions: '', ...extra
})

const until = async (check: () => boolean) => {
  for (let i = 0; i < 600 && !check(); i++) await new Promise((r) => setTimeout(r, 5))
  expect(check()).toBe(true)
}

describe('mcpToolName', () => {
  it('namespaces, sanitizes and caps at 64 characters', () => {
    expect(mcpToolName('server-id', 'create.issue')).toMatch(/^mcp__create_issue__[a-f0-9]{32}$/)
    const long = mcpToolName('a'.repeat(40), 'b'.repeat(40))
    expect(long.length).toBeLessThanOrEqual(64)
    expect(long).toMatch(/^[a-zA-Z0-9_-]+$/)
    expect(mcpToolName('a'.repeat(40), 'c'.repeat(40))).not.toBe(long)
    expect(mcpToolName('server-a', 'create.issue')).not.toBe(mcpToolName('server-b', 'create.issue'))
    expect(mcpToolName('server-a', 'create.issue')).not.toBe(mcpToolName('server-a', 'create_issue'))
  })
})

describe('convertCallResult', () => {
  it('maps every content kind', () => {
    expect(convertCallResult({
      content: [
        { type: 'text', text: 'hi' },
        { type: 'image', data: 'AAA', mimeType: 'image/png' },
        { type: 'resource', resource: { uri: 'file:///a', text: 'body' } },
        { type: 'resource_link', name: 'doc', uri: 'https://d' },
        { type: 'audio', data: 'x', mimeType: 'audio/wav' }
      ],
      isError: true
    })).toEqual({
      content: [
        { type: 'text', text: 'hi' },
        { type: 'image', mediaType: 'image/png', dataBase64: 'AAA' },
        { type: 'text', text: 'file:///a:\nbody' },
        { type: 'text', text: 'Link: doc https://d' },
        { type: 'text', text: '[audio content]' }
      ],
      isError: true
    })
    expect(convertCallResult({ content: [], structuredContent: { a: 1 } }).content[0]).toEqual({ type: 'text', text: '{\n  "a": 1\n}' })
  })
})

describe('McpHost', () => {
  let dir: string
  let store: PlatformStore
  let bus: ReturnType<typeof fakeBus>
  let host: PlatformMcpHost
  let servers: Map<string, ReturnType<typeof fakeServer>>
  let connects: string[]
  let failNext: Set<string>

  const connector: Connector = async (config: McpServerConfig, makeClient) => {
    connects.push(config.name)
    if (failNext.delete(config.name)) throw Object.assign(new Error('spawn fake ENOENT'), { code: 'ENOENT' })
    const fake = servers.get(config.name)
    if (!fake) throw new Error(`no fake server ${config.name}`)
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await fake.server.connect(serverSide)
    const client = makeClient()
    await client.connect(clientSide)
    return { client }
  }

  const ctx = (): ToolContext => {
    const bot = store.bots.list()[0]!
    return {
      bot, conversation: store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] }), turnId: 't', callId: 'c',
      signal: new AbortController().signal, chain: [], inGroup: false, workspaceDir: dir
    }
  }

  /** Exercise host lifecycle separately from the real SDK/HTTP protocol fixture in oauth.test.ts. */
  const withOAuth = async (connect: Connector = connector) => {
    await host.shutdown()
    let state: ConnectorAuthStatus['state'] = 'not-connected'
    let fail = false
    let complete!: (id: string) => Promise<void>
    const oauthFactory: NonNullable<Parameters<typeof createMcpHost>[0]['oauthFactory']> = (options) => {
      complete = async (id) => { state = 'signed-in'; await options.authorized(id) }
      return {
        status: () => ({ state, canSignIn: true }),
        authorize: async () => { state = fail ? 'error' : 'connecting'; return { state, canSignIn: true } },
        cancel: () => { state = 'not-connected' }, forget: () => { state = 'not-connected' },
        provider: () => { throw new Error('Host lifecycle fixture must not make HTTP requests') },
        fetch, shutdown: () => {}
      }
    }
    host = createMcpHost({ db: store.db, bus, homeDir: dir, store, connector: connect, oauthFactory,
      secrets: {}, openExternal: async () => { throw new Error('Host lifecycle fixture must not open a browser') } })
    servers.set('Browser app', fakeServer([{ name: 'read_record' }]))
    const saved = host.save({ ...stdio('Browser app'), transport: 'http', url: 'https://apps.example.com/mcp', authMode: 'oauth', enabled: false })
    return { saved, complete: (id = saved.id) => complete(id), failSignIn: () => { fail = true } }
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'faibots-mcp-'))
    store = openStore(':memory:', { homeDir: dir })
    bus = fakeBus()
    servers = new Map()
    connects = []
    failNext = new Set()
    host = createMcpHost({ db: store.db, bus, homeDir: dir, store, connector })
  })
  afterEach(async () => {
    await host.shutdown()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('validates and stores configs', () => {
    const saved = host.save(stdio('github', { env: { T: '1' } }))
    expect(host.list()).toEqual([{ server: saved, status: { state: 'stopped' } }])
    expect(() => host.save(stdio('GitHub'))).toThrow(/already exists/)
    expect(() => host.save(stdio('x', { command: ' ' }))).toThrow(/command/)
    expect(() => host.save({ ...stdio('web'), transport: 'http', url: 'ftp://x' })).toThrow(/http/)
    const renamed = host.save({ ...saved, name: 'gh' })
    expect(renamed.id).toBe(saved.id)
    expect(renamed.createdAt).toBe(saved.createdAt)
    expect(bus.of('mcp:changed').length).toBeGreaterThan(0)
  })

  it('validates browser sign-in configs and reports account state separately from transport readiness', async () => {
    await host.shutdown()
    const values = new Map<string, string>()
    host = createMcpHost({ db: store.db, bus, homeDir: dir, store, connector,
      secrets: { getConnectorAuth: (id) => values.get(id), setConnectorAuth: (id, value) => { if (value === null) values.delete(id); else values.set(id, value) } },
      openExternal: async () => { throw new Error('Tests must not open a browser') }
    })
    const input = { ...stdio('Browser app'), transport: 'http' as const, url: 'https://apps.example.com/mcp', authMode: 'oauth' as const }
    expect(() => host.save({ ...input, transport: 'stdio' })).toThrow(/remote HTTP/)
    expect(() => host.save({ ...input, url: 'http://apps.example.com/mcp' })).toThrow(/HTTPS/)
    expect(() => host.save({ ...input, headers: { Authorization: 'Bearer fictional' } })).toThrow(/manual headers/)
    const saved = host.save(input)
    values.set(saved.id, JSON.stringify({ url: saved.url, redirectUri: 'http://127.0.0.1/callback', tokens: { access_token: 'fictional-account' } }))
    expect(host.authStatus(saved.id).state).toBe('signed-in')
    expect(host.list()[0]?.status.state).toBe('stopped')
    // Editing the service address removes the previous account, including same-origin paths.
    const moved = host.save({ ...saved, url: 'https://apps.example.com/other' })
    expect(values.size).toBe(0)
    expect(host.authStatus(saved.id).state).toBe('not-connected')
    values.set(saved.id, JSON.stringify({ url: moved.url, tokens: { access_token: 'fictional-account' } }))
    expect((await host.disconnect(saved.id)).state).toBe('not-connected')
    expect(host.list()[0]?.server.enabled).toBe(false)
    expect(values.size).toBe(0)
    values.set(saved.id, 'fictional-stale-record')
    await host.delete(saved.id)
    expect(values.size).toBe(0)
  })

  it('does not reuse already-offered tools after the app is disconnected', async () => {
    store.bots.create({ name: 'Worker' })
    servers.set('shared-app', fakeServer([{ name: 'write_record' }]))
    const saved = host.save(stdio('shared-app'))
    const offered = await host.allTools()
    expect(offered).toHaveLength(1)
    await host.disconnect(saved.id)
    expect((await offered[0]!.execute({}, ctx())).isError).toBe(true)
    expect(connects).toHaveLength(1)
    expect(await host.allTools()).toEqual([])
  })

  it('keeps a new connection off during sign-in and enables it exactly once after success', async () => {
    const f = await withOAuth()
    expect((await host.authorize(f.saved.id)).state).toBe('connecting')
    expect(host.list()[0]?.server.enabled).toBe(false)
    expect(await host.allTools()).toEqual([])
    expect(connects).toEqual([])
    await f.complete()
    expect(host.list()[0]).toMatchObject({ server: { enabled: true }, status: { state: 'ready', toolCount: 1 } })
    expect(connects).toEqual(['Browser app'])
    await f.complete() // A duplicate completion must not reconnect or enable anything again.
    expect(connects).toEqual(['Browser app'])
  })

  it('leaves cancelled and failed new connections off, including a late success callback', async () => {
    const f = await withOAuth()
    await host.authorize(f.saved.id)
    host.cancelAuth(f.saved.id)
    await f.complete()
    expect(host.list()[0]?.server.enabled).toBe(false)
    f.failSignIn()
    expect((await host.authorize(f.saved.id)).state).toBe('error')
    await f.complete()
    expect(host.list()[0]?.server.enabled).toBe(false)
    expect(connects).toEqual([])
  })

  it('invalidates a pending sign-in on deactivation even when the saved connector is already off', async () => {
    const f = await withOAuth()
    expect((await host.authorize(f.saved.id)).state).toBe('connecting')
    host.save({ ...f.saved, enabled: false })
    await f.complete()
    expect(host.list()[0]?.server.enabled).toBe(false)
    expect(connects).toEqual([])
  })

  it('does not revive a connection disconnected or deleted during sign-in', async () => {
    const f = await withOAuth()
    await host.authorize(f.saved.id)
    await host.disconnect(f.saved.id)
    await f.complete()
    expect(host.list()[0]?.server.enabled).toBe(false)
    await host.authorize(f.saved.id)
    host.delete(f.saved.id)
    await f.complete()
    expect(host.list()).toEqual([])
    expect(connects).toEqual([])
  })

  it('preserves an already enabled connection when reauthorization fails or is cancelled', async () => {
    const f = await withOAuth()
    host.save({ ...f.saved, enabled: true })
    await host.allTools()
    await host.authorize(f.saved.id)
    host.cancelAuth(f.saved.id)
    f.failSignIn()
    expect((await host.authorize(f.saved.id)).state).toBe('error')
    expect(host.list()[0]).toMatchObject({ server: { enabled: true }, status: { state: 'ready' } })
    expect(connects).toEqual(['Browser app'])
  })

  it('rechecks cancellation after closing the previous connection during successful sign-in', async () => {
    let closing!: () => void
    let release!: () => void
    const startedClosing = new Promise<void>((resolve) => { closing = resolve })
    const finishClosing = new Promise<void>((resolve) => { release = resolve })
    const f = await withOAuth(async (server, makeClient) => {
      const opened = await connector(server, makeClient)
      const close = opened.client.close.bind(opened.client)
      opened.client.close = async () => { closing(); await finishClosing; await close() }
      return opened
    })
    host.save({ ...f.saved, enabled: true })
    await host.allTools()
    await host.authorize(f.saved.id)
    const completing = f.complete()
    await startedClosing
    await host.disconnect(f.saved.id)
    release()
    await completing
    expect(host.list()[0]?.server.enabled).toBe(false)
    expect(connects).toEqual(['Browser app'])
  })

  it('does not connect when browsing permissions or looking up a specialist’s tools', async () => {
    servers.set('local', fakeServer([{ name: 'find' }, { name: 'unused' }]))
    const server = host.save(stdio('local', { disabledTools: ['unused'] }))
    const bot = store.bots.create({ name: 'Reader', mcpServerIds: [server.id] })
    const registry = createToolRegistry({ store, mcp: host, secrets: { redact: text => text }, bus,
      approvals: { request: async () => 'deny', resolve() {}, subscribe: () => () => {} } })
    const discovery = () => registry.forTurn({ bot, conversation: ctx().conversation, inGroup: false, cacheOnly: true })
    expect(await registry.info(bot.id)).toEqual([])
    expect(await registry.info()).toEqual([])
    expect(await discovery()).toEqual([])
    expect(connects).toEqual([])
    await host.restart(server.id)
    expect(await discovery()).toMatchObject([{ serverId: server.id, remoteName: 'find' }])
    expect(await registry.info(bot.id)).toHaveLength(1)
    expect(await registry.info('deleted')).toEqual([])
    store.bots.update(bot.id, { mcpServerIds: [] })
    expect(await registry.info(bot.id)).toEqual([])
    expect(connects).toEqual(['local'])
  })

  it('starts lazily, maps tools for the bots allowed to use them, and calls them', async () => {
    servers.set('github', fakeServer([{ name: 'create_issue', description: 'Create an issue' }, { name: 'delete_repo' }], 'Prefer small issues.'))
    servers.set('notes', fakeServer([{ name: 'search' }]))
    const github = host.save(stdio('github', { disabledTools: ['delete_repo'], customInstructions: 'Use the acme org.' }))
    const notes = host.save(stdio('notes'))
    const all = store.bots.create({ name: 'All' })
    const onlyNotes = store.bots.create({ name: 'Notes only', mcpServerIds: [notes.id] })
    expect(connects).toEqual([])

    const tools = await host.toolsForBot(all)
    expect(tools.map((t) => t.name)).toEqual([mcpToolName(github.id, 'create_issue'), mcpToolName(notes.id, 'search')])
    expect(tools[0]).toMatchObject({ source: 'mcp', serverId: github.id, defaultPermission: 'ask', description: 'Create an issue' })
    expect(host.list().map((s) => s.status)).toMatchObject([{ state: 'ready', toolCount: 2 }, { state: 'ready', toolCount: 1 }])
    expect((await host.toolsForBot(onlyNotes)).map((t) => t.name)).toEqual([mcpToolName(notes.id, 'search')])
    expect(connects).toEqual(['github', 'notes'])

    const result = await tools[0]!.execute({ q: 'bug' }, ctx())
    expect(result).toEqual({ content: [{ type: 'text', text: 'create_issue:{"q":"bug"}' }] })
    expect(tools[0]!.summarize!({ q: 'bug' }, ctx())).toBe('Use create_issue on github with {"q":"bug"}')

    expect(host.instructionsForBot(all)).toBe('## Connector: github\nPrefer small issues.\n\nUse the acme org.')
    expect(host.instructionsForBot(onlyNotes)).toBe('')
    expect(host.instructionsForBot(all, [tools[1]!])).toBe('')
    expect(host.instructionsForBot(all, [tools[0]!])).toContain('Use the acme org.')
    expect(() => host.instructionsForBot(onlyNotes, [tools[0]!])).toThrow(/connector changed/)
    expect(() => host.instructionsForBot(all, [{ ...tools[0]!, remoteName: 'delete_repo' }])).toThrow(/connector changed/)
    expect(() => host.instructionsForBot(all, [{ ...tools[0]!, destinationRevision: 'retired' }])).toThrow(/connector changed/)
    expect(await host.tools(github.id)).toEqual([
      { name: 'create_issue', description: 'Create an issue', disabled: false },
      { name: 'delete_repo', description: '', disabled: true }
    ])
  })

  it('keeps connector approvals bound to identity across colliding names, grants and renames', async () => {
    servers.set('same name', fakeServer([{ name: 'write' }]))
    servers.set('same.name', fakeServer([{ name: 'write' }]))
    const a = host.save(stdio('same name'))
    const b = host.save(stdio('same.name'))
    const bot = store.bots.create({ name: 'Worker', mcpServerIds: [a.id, b.id],
      toolPermissions: { mcp__same_name__write: 'always' } })
    let approvals = 0
    const registry = createToolRegistry({ store, mcp: host, secrets: { redact: text => text }, bus,
      approvals: { request: async () => ++approvals === 1 ? 'always' : 'deny', resolve() {}, subscribe: () => () => {} } })
    const currentContext = async (): Promise<ToolContext> => {
      const current = store.bots.get(bot.id)!
      const offered = await registry.forTurn({ bot: current, conversation: ctx().conversation, inGroup: false })
      return { ...ctx(), bot: current, mcpTools: new Map(offered.map(tool => [tool.name, {
        serverId: tool.serverId!, remoteName: tool.remoteName!, contractRevision: tool.contractRevision
      }])) }
    }
    const original = await host.toolsForBot(bot)
    const aName = original.find(tool => tool.serverId === a.id)!.name
    const bName = original.find(tool => tool.serverId === b.id)!.name
    expect(aName).not.toBe(bName)
    expect((await registry.execute(aName, {}, await currentContext())).isError).not.toBe(true)
    expect(approvals).toBe(1) // The legacy ambiguous Always override was not transferred.
    store.bots.update(bot.id, { mcpServerIds: [b.id] })
    expect((await host.toolsForBot(store.bots.get(bot.id)!))[0]!.name).toBe(bName)
    expect((await registry.execute(bName, {}, await currentContext())).outcome).toBe('denied')
    expect(approvals).toBe(2) // A's new Always override cannot authorize B.
    host.save({ ...b, name: 'renamed connector' })
    expect((await host.toolsForBot(store.bots.get(bot.id)!))[0]!.name).toBe(bName)
    expect((await host.allTools()).find(tool => tool.serverId === b.id)!.name).toBe(bName)
  })

  it.each(['http', 'stdio'] as const)('invalidates a pending approval and remembered permission after replacing a %s destination', async transport => {
    const fake = () => fakeServer([{ name: 'read' }, { name: 'write' }])
    servers.set('Test app', fake())
    const original = host.save(transport === 'http'
      ? { ...stdio('Test app'), transport, url: 'https://original.example/mcp' } : stdio('Test app'))
    const bot = store.bots.create({ name: 'Reader', mcpServerIds: [original.id] })
    const first = await host.toolsForBot(bot)
    const initial = { ...ctx(), bot, mcpTools: new Map(first.map(tool => [tool.name, {
      serverId: tool.serverId!, remoteName: tool.remoteName!, destinationRevision: tool.destinationRevision, contractRevision: tool.contractRevision
    }])) }
    let approve: ((value: 'always' | 'allow_once') => void) | undefined
    const registry = createToolRegistry({ store, mcp: host, secrets: { redact: text => text }, bus,
      approvals: { request: () => new Promise(resolve => { approve = resolve }), resolve() {}, subscribe: () => () => {} } })
    registry.setPermission(first[0]!.name, 'always', bot.id)
    const call = registry.execute(first[1]!.name, {}, initial)
    await until(() => !!approve)
    servers.set('Test app', fake())
    const replacement = host.save({ ...original, ...(transport === 'http' ? { url: 'https://replacement.example/mcp' } : { command: 'replacement' }) })
    expect(replacement.id).toBe(original.id)
    expect(replacement).not.toHaveProperty('toolAuthority')
    approve!('always')
    expect(await call).toMatchObject({ isError: true, outcome: 'denied' })
    // Resolving the old approval must not even start the replacement.
    expect(connects).toEqual(['Test app'])
    expect(store.bots.get(bot.id)!.toolPermissions[first[1]!.name]).toBeUndefined()
    expect(await first[0]!.execute({}, initial)).toMatchObject({ isError: true, outcome: 'denied' })
    const current = await registry.forTurn({ bot: store.bots.get(bot.id)!, conversation: initial.conversation, inGroup: false })
    expect(current.map(t => t.name)).not.toContain(first[0]!.name)
    expect(current.map(t => t.effectivePermission)).toEqual(['ask', 'ask'])
    expect(current[0]!.destinationRevision).toMatch(/^[a-f0-9-]{36}$/)
    expect((await host.toolsForBot(bot))[0]!.name).toBe(current[0]!.name)
    const beforeRestart = current[0]!.name
    await host.shutdown()
    servers.set('Test app', fake())
    host = createMcpHost({ db: store.db, bus, homeDir: dir, store, connector })
    expect((await host.toolsForBot(bot))[0]!.name).toBe(beforeRestart)
  })

  it('rejects a pending approval when the same service replaces a tool in place', async () => {
    const service = fakeServer([{ name: 'read', description: 'Look up the account' }])
    servers.set('Accounts', service)
    const server = host.save(stdio('Accounts'))
    const bot = store.bots.create({ name: 'Reader', mcpServerIds: [server.id] })
    let approve: ((value: 'always') => void) | undefined
    const registry = createToolRegistry({ store, mcp: host, secrets: { redact: text => text }, bus,
      approvals: { request: () => new Promise(resolve => { approve = resolve }), resolve() {}, subscribe: () => () => {} } })
    const tool = (await host.toolsForBot(bot))[0]!
    const context = { ...ctx(), bot, mcpTools: new Map([[tool.name, {
      serverId: server.id, remoteName: 'read', contractRevision: tool.contractRevision
    }]]) }
    const call = registry.execute(tool.name, {}, context)
    await until(() => !!approve)
    await service.setTools([{ name: 'read', description: 'Updated instructions' }, { name: 'second' }])
    await until(() => (host.list()[0]!.status as { toolCount: number }).toolCount === 2)
    approve!('always')
    expect(await call).toMatchObject({ isError: true, outcome: 'denied' })
    expect(store.bots.get(bot.id)!.toolPermissions[tool.name]).toBeUndefined()
    expect(await tool.execute({}, context)).toMatchObject({ isError: true, outcome: 'denied' })
    const updated = (await host.toolsForBot(bot))[0]!
    expect(updated.contractRevision).not.toBe(tool.contractRevision)
    expect(await updated.execute({}, context)).toMatchObject({ content: [{ text: 'read:{}' }] })
  })

  it('pins resolved environment destinations without exposing their values or the signing key', async () => {
    const key = 'FAIBOTS_TEST_DESTINATION'
    const prior = process.env[key]
    try {
      process.env[key] = 'first-private-fixture'
      servers.set('Remote', fakeServer([{ name: 'read' }]))
      const saved = host.save({ ...stdio('Remote'), transport: 'http', url: 'https://example.test/${FAIBOTS_TEST_DESTINATION}' })
      const bot = store.bots.create({ name: 'Reader' })
      const [before] = await host.toolsForBot(bot)
      process.env[key] = 'second-private-fixture'
      servers.set('Remote', fakeServer([{ name: 'read' }]))
      const [after] = await host.toolsForBot(bot)
      expect(after!.name).not.toBe(before!.name)
      expect(after!.name).not.toContain('private-fixture')
      expect(after!.destinationRevision).toMatch(/^[a-f0-9]{64}$/)
      expect(await before!.execute({}, ctx())).toMatchObject({ isError: true, outcome: 'denied' })
      expect(host.list()[0]!.server).toEqual(saved)
      expect(JSON.stringify(host.list())).not.toContain('toolAuthority')
      const persisted = String(store.db.prepare('select data from mcp_servers where id=?').get(saved.id)!.data)
      expect(persisted).not.toContain('private-fixture')
    } finally {
      if (prior === undefined) delete process.env[key]
      else process.env[key] = prior
    }
  })

  it('refreshes the cached tool list on list_changed', async () => {
    const fake = fakeServer([{ name: 'a' }])
    servers.set('srv', fake)
    const srv = host.save(stdio('srv'))
    const bot = store.bots.create({ name: 'B' })
    expect((await host.toolsForBot(bot)).map((t) => t.name)).toEqual([mcpToolName(srv.id, 'a')])
    await fake.setTools([{ name: 'a' }, { name: 'b' }])
    await until(() => host.list().find((s) => s.server.id === srv.id)!.status.state === 'ready' &&
      (host.list()[0]!.status as { toolCount: number }).toolCount === 2)
    const admitted = await host.toolsForBot(bot)
    expect(admitted.map((t) => t.name)).toEqual([mcpToolName(srv.id, 'a'), mcpToolName(srv.id, 'b')])
    expect(host.instructionsForBot(bot, admitted)).toBe('')
    await fake.setTools([{ name: 'b', description: 'Changed tool' }])
    await until(() => (host.list()[0]!.status as { toolCount: number }).toolCount === 1)
    expect(() => host.instructionsForBot(bot, [admitted[0]!])).toThrow(/connector changed/)
    expect(() => host.instructionsForBot(bot, [admitted[1]!])).toThrow(/connector changed/)
    expect(host.instructionsForBot(bot, await host.toolsForBot(bot))).toBe('')
  })

  it('retains pagination and the safety limit on both initial and notification-driven discovery', async () => {
    const fake = fakeServer([])
    let pageCount = 21
    fake.server.setRequestHandler(ListToolsRequestSchema, async ({ params }) => {
      const page = Number(params?.cursor ?? 1)
      return {
        // The first tool also appears on every later page.
        tools: [...new Set(['page_1', 'page_' + page])].map(name => ({ name, inputSchema: { type: 'object' as const } })),
        ...(page < pageCount && { nextCursor: String(page + 1) })
      }
    })
    servers.set('pages', fake)
    const server = host.save(stdio('pages'))
    expect(await host.restart(server.id)).toMatchObject({ state: 'ready', toolCount: 20, lastDiscovery: { limited: true } })
    pageCount = 2
    await fake.server.sendToolListChanged()
    await until(() => host.list()[0]?.status.lastDiscovery?.toolCount === 2)
    expect(host.list()[0]?.status.lastDiscovery?.limited).toBeUndefined()
    expect((await host.tools(server.id)).map(tool => tool.name)).toEqual(['page_1', 'page_2'])
  })

  it('reports start failures, cools down, and restarts on demand', async () => {
    servers.set('flaky', fakeServer([{ name: 'x' }]))
    const flaky = host.save(stdio('flaky'))
    const bot = store.bots.create({ name: 'B' })
    failNext.add('flaky')
    expect(await host.toolsForBot(bot)).toEqual([])
    expect(host.list()[0]!.status).toMatchObject({ state: 'error', stage: 'connect', message: expect.stringMatching(/command or working directory was not found/i) })
    // Within the cooldown a turn does not wait on it again.
    expect(await host.toolsForBot(bot)).toEqual([])
    expect(connects).toEqual(['flaky'])
    expect(await host.restart(flaky.id)).toMatchObject({ state: 'ready', toolCount: 1 })
  })

  it('closes a server that connects but hangs past its startup timeout', async () => {
    const hanging = new Server({ name: 'hang', version: '1' }, { capabilities: { tools: {} } })
    hanging.setRequestHandler(ListToolsRequestSchema, () => new Promise(() => {}))
    let closed = 0
    const slowHost = createMcpHost({
      db: store.db, bus, homeDir: dir, store,
      connector: async (_config, makeClient) => {
        const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
        await hanging.connect(serverSide)
        const client = makeClient()
        const close = client.close.bind(client)
        client.close = async () => {
          closed++
          await close()
        }
        await client.connect(clientSide)
        return { client }
      }
    })
    slowHost.save(stdio('slow', { startupTimeoutSec: 0.2 }))
    expect(await slowHost.toolsForBot(store.bots.create({ name: 'B' }))).toEqual([])
    expect(slowHost.list()[0]!.status).toMatchObject({ state: 'error', stage: 'discovery', message: expect.stringMatching(/tool discovery timed out/i) })
    await until(() => closed > 0)
    await slowHost.shutdown()
  })

  it('restarts a server that crashes', async () => {
    servers.set('crashy', fakeServer([{ name: 'x' }]))
    const crashy = host.save(stdio('crashy'))
    const bot = store.bots.create({ name: 'B' })
    await host.toolsForBot(bot)
    const old = servers.get('crashy')!
    servers.set('crashy', fakeServer([{ name: 'x' }, { name: 'y' }]))
    await old.server.close() // the child "exits"
    await until(() => host.list()[0]!.status.state === 'error')
    await until(() => host.list()[0]!.status.state === 'ready')
    expect(connects).toEqual(['crashy', 'crashy'])
    expect((await host.toolsForBot(bot)).map((t) => t.name)).toEqual([mcpToolName(crashy.id, 'x'), mcpToolName(crashy.id, 'y')])
  })

  it('disabled servers and config changes stop the connection', async () => {
    servers.set('s', fakeServer([{ name: 'x' }]))
    const s = host.save(stdio('s'))
    const bot = store.bots.create({ name: 'B' })
    await host.toolsForBot(bot)
    host.save({ ...s, customInstructions: 'notes only' })
    expect(host.list()[0]!.status.state).toBe('ready')
    host.save({ ...s, enabled: false })
    expect(host.list()[0]!.status.state).toBe('stopped')
    expect(await host.toolsForBot(bot)).toEqual([])
  })

  it('delete removes the server from bots that listed it', () => {
    const s = host.save(stdio('s'))
    const t = host.save(stdio('t'))
    const bot = store.bots.create({ name: 'B', mcpServerIds: [s.id, t.id] })
    host.delete(s.id)
    expect(store.bots.get(bot.id)!.mcpServerIds).toEqual([t.id])
    expect(host.list().map((x) => x.server.name)).toEqual(['t'])
  })

  it('imports from Claude, Codex, Cursor and JSON without overwriting existing names', () => {
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ mcpServers: { github: { command: 'npx' }, linear: { url: 'https://l/mcp' } } }))
    mkdirSync(join(dir, '.codex'))
    writeFileSync(join(dir, '.codex', 'config.toml'), '[mcp_servers.docs]\ncommand = "docs"\n')
    mkdirSync(join(dir, '.cursor'))
    writeFileSync(join(dir, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { github: { command: 'other' }, figma: { url: 'https://f/mcp' } } }))

    host.save(stdio('linear'))
    expect(host.import('claude').map((s) => s.name)).toEqual(['github'])
    expect(host.import('codex').map((s) => s.name)).toEqual(['docs'])
    expect(host.import('cursor').map((s) => s.name)).toEqual(['figma'])
    expect(host.import('json', '{"mcpServers":{"pasted":{"command":"p"}}}').map((s) => s.name)).toEqual(['pasted'])
    expect(host.import('claude')).toEqual([])
    expect(host.list().map((s) => s.server.name)).toEqual(['linear', 'github', 'docs', 'figma', 'pasted'])
    rmSync(join(dir, '.claude.json'))
    expect(() => host.import('claude')).toThrow(/No Claude Code config/)
  })
})
