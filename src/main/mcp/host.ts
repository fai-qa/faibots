// Local MCP client host. Servers start lazily (the first time a bot or the settings screen needs
// their tools), tool lists are cached and refreshed on list_changed, and a server that crashes
// is restarted with backoff. Bots see tools as mcp__<server>__<tool>.

import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { browserActionSummary } from './browser-action'
import { CONNECTOR_DEFAULT_PERMISSION } from '@shared/permission-presets'
import { ConnectionFailure, connectionFailure, httpStatus } from './host-diagnostics'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import type { Bot, Id, McpConnectionStage, McpServerConfig, McpServerStatus } from '@shared/domain'
import type { EventBus, McpHost, McpImportSource, SecretVault, Store, ToolDefinition, ToolResult, ToolResultContent } from '../contracts'
import { createConnectorOAuth, validateOAuthUrl } from './oauth'
import { num, parseJson, str, type Db, type Row } from '../store/db'
import { errorResult } from '../tools/define'
import type { McpToolSource } from '../tools/registry'
import {
  expandEnv, parseClaudeConfig, parseCodexConfig, parseCursorConfig, parseMcpJson, type McpServerInput
} from './config-import'

const CLIENT_INFO = { name: 'faibots', version: '0.1.0' }
const DEFAULT_STARTUP_SEC = 30
const TOOL_CALL_TIMEOUT_MS = 10 * 60_000
/** Delays before restarting a crashed server; after the last one we wait for the next use. */
const RESTART_BACKOFF_MS = [1_000, 2_000, 5_000, 15_000, 30_000]
/** A server that failed to start is not retried on every turn for this long. */
const FAILURE_COOLDOWN_MS = 30_000
const STABLE_AFTER_MS = 60_000
const MAX_INSTRUCTIONS = 10_000
/** Windows variables npx/cmd-based servers need, beyond the SDK's safe default set. */
const EXTRA_WINDOWS_ENV = ['PATHEXT', 'COMSPEC', 'WINDIR', 'PROGRAMDATA', 'ProgramFiles(x86)', 'CommonProgramFiles', 'TMP', 'OS', 'NUMBER_OF_PROCESSORS']

/** Connects a client to a server; replaceable in tests. */
export type Connector = (server: McpServerConfig, makeClient: () => Client) => Promise<{ client: Client }>

type ServerTool = Pick<Tool, 'name' | 'description' | 'inputSchema' | 'title'>

interface Conn {
  status: McpServerStatus
  destinationRevision?: string
  client?: Client
  tools: (ServerTool & { contractRevision: string })[]
  instructions?: string
  starting?: Promise<void>
  /** Bumped on every start/stop, so callbacks from an old client are ignored. */
  generation: number
  attempts: number
  failedAt?: number
  connectedAt?: number
  retryTimer?: NodeJS.Timeout
  pendingClients?: Set<Client>
}

export interface PlatformMcpHost extends McpHost, McpToolSource {}

const sanitize = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_')

/** Stable permission identity: neither display-name collisions nor grant order can reassign it.
 * Old name-only overrides intentionally do not migrate: their connector authority is ambiguous.
 * Keep a readable tool prefix and a 128-bit fingerprint of the server id + original tool name. */
export function mcpToolName(serverId: Id, toolName: string, revision?: string): string {
  const parts = revision ? [serverId, toolName, revision] : [serverId, toolName]
  const identity = createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)
  return `mcp__${sanitize(toolName).slice(0, 20)}__${identity}`
}

type Authority = { key: string; revision?: string }
type StoredConfig = Partial<McpServerConfig> & { toolAuthority?: Authority }

function toConfig(r: Row): McpServerConfig {
  const { toolAuthority: _private, ...data } = parseJson<StoredConfig>(r['data'], {})
  return {
    transport: 'stdio',
    enabled: true,
    disabledTools: [],
    customInstructions: '',
    ...data,
    id: str(r['id']),
    name: str(r['name']),
    createdAt: num(r['created_at']),
    updatedAt: num(r['updated_at'])
  }
}

function validate(input: McpServerInput): McpServerInput {
  const name = input.name.trim()
  if (!name) throw new Error('A connector needs a name')
  if (name.length > 64) throw new Error('Connector names are at most 64 characters')
  if (!['stdio', 'http', 'sse'].includes(input.transport)) throw new Error(`Unknown transport "${input.transport}"`)
  if (input.authMode !== undefined && input.authMode !== 'none' && input.authMode !== 'oauth') throw new Error('Unsupported app authentication mode.')
  if (input.authMode === 'oauth') {
    if (input.transport !== 'http') throw new Error('Browser sign-in requires a remote HTTP app.')
    validateOAuthUrl(input.url ?? '')
    if (Object.keys(input.headers ?? {}).length) throw new Error('Browser sign-in cannot be combined with manual headers.')
  }
  if (input.transport === 'stdio') {
    if (!input.command?.trim()) throw new Error('A stdio connector needs a command')
  } else {
    let url: URL
    try {
      url = new URL(input.url ?? '')
    } catch {
      throw new Error('Enter the server URL, e.g. https://example.com/mcp')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Server URLs start with http:// or https://')
  }
  if (input.customInstructions.length > MAX_INSTRUCTIONS) throw new Error(`Instructions are at most ${MAX_INSTRUCTIONS} characters`)
  return {
    ...input,
    name,
    ...(input.command !== undefined && { command: input.command.trim() }),
    ...(input.url !== undefined && { url: input.url.trim() }),
    disabledTools: [...new Set(input.disabledTools)]
  }
}

/** Only transport fields define a destination. Display edits and toggles retain its permission identity. */
function destinationKey(s: McpServerConfig, expand = (value: string) => value): string {
  const pairs = (obj: Record<string, string> = {}) => Object.keys(obj).sort().map(key => [key, expand(obj[key]!)])
  const address = s.transport === 'stdio'
    ? [expand(s.command ?? ''), (s.args ?? []).map(arg => expand(arg)), expand(s.cwd ?? ''), pairs(s.env)]
    : [expand(s.url ?? ''), pairs(s.headers), s.authMode ?? 'none']
  return JSON.stringify([s.transport, ...address])
}

function childEnv(server: McpServerConfig): Record<string, string> {
  const env: Record<string, string> = { ...getDefaultEnvironment() }
  if (process.platform === 'win32') {
    for (const key of EXTRA_WINDOWS_ENV) {
      const value = process.env[key]
      if (value !== undefined) env[key] = value
    }
  }
  for (const [key, value] of Object.entries(server.env ?? {})) env[key] = expandEnv(value)
  return env
}

export function expandedHeaders(server: Pick<McpServerConfig, 'headers'>) {
  return Object.fromEntries(Object.entries(server.headers ?? {}).map(([name, value]) => {
    const resolved = expandEnv(value)
    if (name.toLowerCase() === 'authorization' && /^Bearer\s*$/i.test(resolved)) {
      throw new ConnectionFailure('configuration', 'The access token is missing. Configure the environment variable in the connection settings and restart faibots.')
    }
    return [name, resolved]
  }))
}

/** The real connector: stdio child process, or Streamable HTTP with an SSE fallback. */
export const defaultConnector = async (server: McpServerConfig, makeClient: () => Client, oauth?: { provider: OAuthClientProvider; fetch: typeof fetch }): Promise<{ client: Client }> => {
  if (server.transport === 'stdio') {
    const transport = new StdioClientTransport({
      command: expandEnv(server.command ?? ''),
      args: (server.args ?? []).map((a) => expandEnv(a)),
      env: childEnv(server),
      ...(server.cwd && { cwd: expandEnv(server.cwd) }),
      // Child output can contain credentials or user data. Discard it at the process boundary.
      stderr: 'ignore'
    })
    const client = makeClient()
    await client.connect(transport)
    return { client }
  }

  let url: URL
  try { url = new URL(expandEnv(server.url ?? '')) } catch {
    throw new ConnectionFailure('configuration', 'The configured server URL is invalid. Check the URL and its environment variables in Manage connection.')
  }
  const requestInit = { headers: expandedHeaders(server) }
  if (server.transport === 'http') {
    const client = makeClient()
    try {
      await client.connect(new StreamableHTTPClientTransport(url, { requestInit, ...(oauth && { authProvider: oauth.provider, fetch: oauth.fetch }) }))
      return { client }
    } catch (err) {
      await client.close().catch(() => {})
      const status = httpStatus(err)
      if (oauth || status === 401 || status === 403 || status === 429) throw err
      // Older servers only speak SSE; try that before giving up.
      const fallback = makeClient()
      try {
        await fallback.connect(new SSEClientTransport(url, { requestInit }) as Transport)
        return { client: fallback }
      } catch (fallbackError) {
        await fallback.close().catch(() => {})
        if (httpStatus(fallbackError) === 401 || httpStatus(fallbackError) === 403) throw fallbackError
        throw err
      }
    }
  }
  const client = makeClient()
  await client.connect(new SSEClientTransport(url, { requestInit }) as Transport)
  return { client }
}

function withTimeout<T>(promise: Promise<T>, ms: number, error: () => Error): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(error()), ms)
    })
  ]).finally(() => clearTimeout(timer))
}

/** MCP tool result -> our ToolResult. */
export function convertCallResult(result: Record<string, unknown>): ToolResult {
  const content: ToolResultContent[] = []
  const items = Array.isArray(result['content']) ? (result['content'] as Record<string, unknown>[]) : []
  for (const item of items) {
    switch (item['type']) {
      case 'text':
        content.push({ type: 'text', text: String(item['text'] ?? '') })
        break
      case 'image':
        content.push({ type: 'image', mediaType: String(item['mimeType'] ?? 'image/png'), dataBase64: String(item['data'] ?? '') })
        break
      case 'resource': {
        const resource = (item['resource'] ?? {}) as Record<string, unknown>
        content.push({
          type: 'text',
          text: typeof resource['text'] === 'string'
            ? `${resource['uri'] ?? 'resource'}:\n${resource['text']}`
            : `[binary resource ${resource['uri'] ?? ''} (${resource['mimeType'] ?? 'unknown type'})]`
        })
        break
      }
      case 'resource_link':
        content.push({ type: 'text', text: `Link: ${item['name'] ?? ''} ${item['uri'] ?? ''}`.trim() })
        break
      default:
        content.push({ type: 'text', text: `[${String(item['type'])} content]` })
    }
  }
  if (content.length === 0 && result['structuredContent'] !== undefined) {
    content.push({ type: 'text', text: JSON.stringify(result['structuredContent'], null, 2) })
  }
  if (content.length === 0 && result['toolResult'] !== undefined) {
    content.push({ type: 'text', text: JSON.stringify(result['toolResult'], null, 2) })
  }
  if (content.length === 0) content.push({ type: 'text', text: '(no output)' })
  return { content, ...(result['isError'] === true && { isError: true }) }
}

export function createMcpHost(deps: {
  db: Db
  bus: EventBus
  homeDir: string
  store: Pick<Store, 'bots'>
  connector?: Connector
  secrets?: Pick<SecretVault, 'getConnectorAuth' | 'setConnectorAuth'>
  openExternal?: (url: string) => Promise<void>
  /** Replaceable lifecycle boundary for host tests; production uses the SDK-backed manager. */
  oauthFactory?: typeof createConnectorOAuth
}): PlatformMcpHost {
  const { db, bus } = deps
  const conns = new Map<Id, Conn>()
  const authorizations = new Map<Id, symbol>()

  const changed = () => bus.emit('mcp:changed', { at: Date.now() })
  const oauth = deps.secrets && deps.openExternal ? (deps.oauthFactory ?? createConnectorOAuth)({
    secrets: deps.secrets, openExternal: deps.openExternal, changed,
    authorized: async (id) => {
      const request = authorizations.get(id)
      if (!request) return
      await stop(id, true)
      // Closing an existing transport may yield to cancel, disconnect, delete or a newer sign-in.
      if (authorizations.get(id) !== request) return
      const server = get(id)
      authorizations.delete(id)
      if (!server) return
      if (!server.enabled) save({ ...server, enabled: true })
      await start(id)
    }
  }) : undefined
  const connector = deps.connector ?? ((server, makeClient) => {
    if (server.authMode !== 'oauth') return defaultConnector(server, makeClient)
    if (!oauth) throw new ConnectionFailure('authentication', 'Secure browser sign-in is unavailable. Check the connection settings and retry.')
    let provider: OAuthClientProvider
    try { provider = oauth.provider(server) } catch {
      throw new ConnectionFailure('authentication', 'Sign in to this app from its connection settings, then retry.')
    }
    // A noninteractive session can be challenged again after credentials expire.
    const redirect = provider.redirectToAuthorization.bind(provider)
    provider.redirectToAuthorization = async url => {
      try { await redirect(url) } catch {
        throw new ConnectionFailure('authentication', 'Sign in to this app again from its connection settings, then retry.')
      }
    }
    return defaultConnector(server, makeClient, { provider, fetch: oauth.fetch })
  })
  const all = () => db.prepare('select * from mcp_servers order by created_at, rowid').all().map(toConfig)
  const get = (id: Id) => {
    const row = db.prepare('select * from mcp_servers where id = ?').get(id)
    return row ? toConfig(row) : undefined
  }
  const storedAuthority = (id: Id): Authority | undefined => {
    const row = db.prepare('select data from mcp_servers where id = ?').get(id)
    return row && parseJson<StoredConfig>(row['data'], {}).toolAuthority
  }
  const revisionFor = (server: McpServerConfig): string | undefined => {
    const authority = storedAuthority(server.id)
    if (!/\$\{(?:env:)?[A-Za-z_]/.test(destinationKey(server))) return authority?.revision
    // Templates can silently change the destination or account after an environment edit.
    // A private per-server key keeps the resolved values out of tool names and receipts.
    const key = authority?.key ?? randomBytes(32).toString('hex')
    if (!authority) db.prepare("update mcp_servers set data=json_set(data,'$.toolAuthority',json(?)) where id=?")
      .run(JSON.stringify({ key }), server.id)
    return createHmac('sha256', Buffer.from(key, 'hex')).update(authority?.revision ?? '').update(destinationKey(server, expandEnv)).digest('hex')
  }
  const conn = (id: Id): Conn => {
    let c = conns.get(id)
    if (!c) {
      c = { status: { state: 'stopped' }, tools: [], generation: 0, attempts: 0 }
      conns.set(id, c)
    }
    return c
  }

  const setStatus = (c: Conn, status: McpServerStatus) => {
    c.status = c.status.lastDiscovery ? { lastDiscovery: c.status.lastDiscovery, ...status } : status
    changed()
  }

  const discovered = (c: Conn, tools: ServerTool[], limited: boolean) => {
    // The server can change an identically named tool while the owner is
    // reviewing a request. Compute this once per catalog, never per message.
    c.tools = tools.map(tool => ({ ...tool, contractRevision: createHash('sha256')
      .update(JSON.stringify([tool.name, tool.description, tool.title, tool.inputSchema])).digest('hex') }))
    setStatus(c, {
      state: 'ready', toolCount: tools.length,
      lastDiscovery: { at: Date.now(), toolCount: tools.length, ...(limited && { limited: true }) }
    })
  }

  const failed = (c: Conn, reason: ConnectionFailure) => {
    c.failedAt = Date.now()
    c.tools = []
    c.instructions = undefined
    setStatus(c, { state: 'error', stage: reason.stage, message: reason.message, failedAt: c.failedAt })
  }

  const stop = async (id: Id, forgetDiscovery = false) => {
    const c = conns.get(id)
    if (!c) return
    c.generation++
    clearTimeout(c.retryTimer)
    const clients = new Set(c.pendingClients)
    if (c.client) clients.add(c.client)
    c.pendingClients = undefined
    c.client = undefined
    c.starting = undefined
    c.tools = []
    c.instructions = undefined
    if (forgetDiscovery) c.status = { state: 'stopped' }
    setStatus(c, { state: 'stopped' })
    await Promise.all([...clients].map(client => client.close().catch(() => {})))
  }

  const listAllTools = async (client: Client) => {
    const tools: ServerTool[] = []
    const seen = new Set<string>()
    let cursor: string | undefined
    for (let page = 0; page < 20; page++) {
      const result = await client.listTools(cursor ? { cursor } : undefined)
      // Servers address tools by name. Overlapping pages may repeat the same tool.
      for (const tool of result.tools) {
        if (seen.has(tool.name)) continue
        seen.add(tool.name)
        tools.push(tool)
      }
      cursor = result.nextCursor
      if (!cursor) return { tools, limited: false }
    }
    return { tools, limited: true }
  }

  const scheduleRestart = (id: Id, c: Conn) => {
    if (c.connectedAt && Date.now() - c.connectedAt > STABLE_AFTER_MS) c.attempts = 0
    const delay = RESTART_BACKOFF_MS[c.attempts]
    if (delay === undefined) return // gave up; the next use will try again
    c.attempts++
    const generation = c.generation
    c.retryTimer = setTimeout(() => {
      if (c.generation !== generation) return
      void start(id).catch(() => {})
    }, delay)
    c.retryTimer.unref?.()
  }

  const start = (id: Id): Promise<void> => {
    const saved = get(id)
    if (!saved) return Promise.reject(new Error('Connector not found'))
    const server = saved
    if (!server.enabled) return Promise.reject(new Error('This app connection is turned off.'))
    const c = conn(id)
    if (c.starting) return c.starting
    const revision = revisionFor(server)
    if (revision !== c.destinationRevision) c.status = { state: 'stopped' }
    c.destinationRevision = revision
    const generation = ++c.generation
    clearTimeout(c.retryTimer)
    setStatus(c, { state: 'starting', stage: 'connect' })

    const run = async () => {
      let stage: McpConnectionStage = 'connect'
      // Every client this attempt opens, so a connect or tools/list that hangs past the timeout
      // can still be closed (otherwise its child process or connection outlives the attempt).
      const created = new Set<Client>()
      c.pendingClients = created
      const current = () => c.generation === generation && c.pendingClients === created
      try {
        const makeClient = () => {
          if (!current()) throw new Error('Connection attempt ended.')
          let refreshing = false
          let refreshQueued = false
          const client: Client = new Client(CLIENT_INFO, {
            capabilities: {},
            listChanged: {
              tools: {
                // The SDK's automatic refresh fetches one page. Use the same bounded
                // discovery and generation checks for both initial and changed lists.
                autoRefresh: false,
                onChanged: () => {
                  if (c.generation !== generation || c.client !== client) return
                  refreshQueued = true
                  if (!refreshing) void refresh()
                }
              }
            }
          })
          async function refresh() {
            refreshing = true
            try {
              while (refreshQueued) {
                refreshQueued = false
                const { tools, limited } = await listAllTools(client)
                if (c.generation !== generation || c.client !== client) return
                discovered(c, tools, limited)
              }
            } catch (error) {
              if (c.generation !== generation || c.client !== client) return
              c.client = undefined
              failed(c, connectionFailure(server, 'discovery', error))
              void client.close().catch(() => {})
              scheduleRestart(id, c)
            } finally {
              refreshing = false
            }
          }
          created.add(client)
          return client
        }
        const timeoutSec = server.startupTimeoutSec ?? DEFAULT_STARTUP_SEC
        const opening = (async () => {
          const opened = await connector(server, makeClient)
          if (!current()) {
            await opened.client.close().catch(() => {})
            throw new Error('Connection attempt ended.')
          }
          stage = 'discovery'
          setStatus(c, { state: 'starting', stage })
          return { client: opened.client, ...await listAllTools(opened.client) }
        })()
        opening.catch(() => {}) // a late failure after the timeout is handled below
        const { client, tools, limited } = await withTimeout(opening, timeoutSec * 1000, () => new ConnectionFailure(stage,
          stage === 'discovery' ? 'Tool discovery timed out. Check whether the server is responding, then retry.'
            : 'The connection timed out. Check that the server is running and reachable, then retry.'))
        if (c.generation !== generation) {
          await client.close().catch(() => {})
          return
        }
        c.client = client
        c.instructions = client.getInstructions()?.slice(0, MAX_INSTRUCTIONS)
        c.connectedAt = Date.now()
        c.failedAt = undefined
        client.onclose = () => {
          if (c.generation !== generation || c.client !== client) return
          c.client = undefined
          failed(c, new ConnectionFailure('disconnected', 'The server stopped responding. Check that it is running, then retry.'))
          scheduleRestart(id, c)
        }
        discovered(c, tools, limited)
      } catch (err) {
        if (c.generation !== generation) return
        c.pendingClients = undefined
        for (const client of created) void client.close().catch(() => {})
        const reason = connectionFailure(server, stage, err)
        failed(c, reason)
        throw reason
      } finally {
        if (c.generation === generation) {
          c.starting = undefined
          c.pendingClients = undefined
        }
      }
    }
    c.starting = run()
    return c.starting
  }

  /** Start if needed; skips servers that failed moments ago unless forced. */
  const ensure = async (id: Id, force = false): Promise<Conn> => {
    const server = get(id)
    if (!server?.enabled) throw new Error('This app connection is turned off.')
    const c = conn(id)
    if (c.destinationRevision !== revisionFor(server)) await stop(id, true)
    if (c.status.state === 'ready' && c.client) return c
    if (!force && c.status.state === 'error' && c.failedAt && Date.now() - c.failedAt < FAILURE_COOLDOWN_MS) {
      throw new Error(c.status.message)
    }
    await start(id)
    return c
  }

  const serversForBot = (bot: Bot) =>
    all().filter((s) => s.enabled && (bot.mcpServerIds === 'all' || bot.mcpServerIds.includes(s.id)))

  const definitions = (server: McpServerConfig, c: Conn, revision: string | undefined): ToolDefinition[] =>
    c.tools
      .filter((t) => !server.disabledTools.includes(t.name))
      .map((tool): ToolDefinition => ({
        name: mcpToolName(server.id, tool.name, revision),
        description: (tool.description || tool.title || `${tool.name} from ${server.name}`).slice(0, 4000),
        inputSchema: (tool.inputSchema as Record<string, unknown>) ?? { type: 'object' },
        source: 'mcp',
        serverId: server.id,
        remoteName: tool.name,
        destinationRevision: revision,
        contractRevision: tool.contractRevision,
        defaultPermission: CONNECTOR_DEFAULT_PERMISSION,
        activityLabel: `Using ${server.name}`,
        summarize: (input) => {
          const browserAction = browserActionSummary(tool.name, input)
          if (browserAction) return browserAction
          const args = JSON.stringify(input ?? {})
          return `Use ${tool.name} on ${server.name}${args === '{}' ? '' : ` with ${args.length > 500 ? `${args.slice(0, 500)}…` : args}`}`
        },
        async execute(input, ctx) {
          const stillGranted = () => {
            const current = get(server.id)
            return !!current?.enabled && !current.disabledTools.includes(tool.name) && revision === revisionFor(current)
          }
          const changed = () => ({
            ...errorResult('This connector changed before the call ran. Start a new turn to use its current tools.'), outcome: 'denied' as const
          })
          if (!stillGranted()) return changed()
          let live: Conn
          try {
            live = await ensure(server.id)
          } catch (err) {
            return errorResult(`${server.name} is not available: ${err instanceof Error ? err.message : String(err)}`)
          }
          if (live.destinationRevision !== revision || !stillGranted() ||
              !live.tools.some(t => t.name === tool.name && t.contractRevision === tool.contractRevision)) return changed()
          try {
            const result = await live.client!.callTool(
              { name: tool.name, arguments: (input ?? {}) as Record<string, unknown> },
              undefined,
              { signal: ctx.signal, timeout: TOOL_CALL_TIMEOUT_MS, resetTimeoutOnProgress: true }
            )
            return convertCallResult(result as Record<string, unknown>)
          } catch (err) {
            if (ctx.signal.aborted) return errorResult('Cancelled.')
            return errorResult(`${tool.name} on ${server.name} failed. Check the connection and tool permissions, then retry.`)
          }
        }
      }))

  /** Unique names across servers (two servers can sanitize to the same prefix). */
  const dedupe = (defs: ToolDefinition[]) => {
    const seen = new Set<string>()
    return defs.map((def) => {
      let name = def.name
      for (let n = 2; seen.has(name); n++) name = `${def.name.slice(0, 60)}_${n}`
      seen.add(name)
      return name === def.name ? def : { ...def, name }
    })
  }

  const toolsFor = async (servers: McpServerConfig[], cacheOnly = false) => {
    const lists = await Promise.all(
      servers.map(async (server) => {
        try {
          const revision = revisionFor(server)
          const connection = cacheOnly ? conns.get(server.id) : await ensure(server.id)
          if (!connection?.client || connection.status.state !== 'ready') return []
          const current = get(server.id)
          if (!current?.enabled || revision !== revisionFor(current) || revision !== connection.destinationRevision) return []
          return definitions(current, connection, revision)
        } catch {
          return [] // its status already says why
        }
      })
    )
    return dedupe(lists.flat())
  }

  const save = (input: McpServerInput & { id?: Id }): McpServerConfig => {
    const clean = validate(input)
    const existing = input.id ? get(input.id) : undefined
    if (input.id && !existing) throw new Error('Connector not found')
    const clash = all().find((s) => s.name.toLowerCase() === clean.name.toLowerCase() && s.id !== input.id)
    if (clash) throw new Error(`A connector named "${clean.name}" already exists`)
    const now = Date.now()
    const { id: _ignored, toolAuthority: _untrusted, ...fields } = clean as McpServerInput & { id?: Id; toolAuthority?: unknown }
    const config: McpServerConfig = {
      ...fields,
      id: existing?.id ?? randomUUID(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    const { id, name, createdAt, updatedAt, ...data } = config
    const changedDestination = !!existing && destinationKey(existing) !== destinationKey(config)
    const authority = existing && storedAuthority(id)
    const toolAuthority: Authority = { key: authority?.key ?? randomBytes(32).toString('hex'),
      revision: changedDestination ? randomUUID() : authority?.revision }
    if (existing && (existing.url !== config.url || existing.authMode !== config.authMode)) {
      authorizations.delete(id)
      oauth?.forget(id)
    } else if (existing && !config.enabled && (existing.enabled || authorizations.has(id))) {
      // A bundle can be deactivated while a previously turned-off connector
      // still has an outstanding sign-in. Its callback must not turn it back on.
      authorizations.delete(id)
      oauth?.cancel(id)
    }
    db.prepare(
      `insert into mcp_servers (id, name, data, created_at, updated_at) values (?, ?, ?, ?, ?)
       on conflict (id) do update set name = excluded.name, data = excluded.data, updated_at = excluded.updated_at`
    ).run(id, name, JSON.stringify({ ...data, toolAuthority }), createdAt, updatedAt)
    if (changedDestination || (existing && existing.enabled !== config.enabled)) void stop(id, changedDestination) // reconnects on next use
    changed()
    return config
  }

  const importFile = (path: string, label: string, parse: (text: string) => McpServerInput[]) => {
    if (!existsSync(path)) throw new Error(`No ${label} config found at ${path}`)
    return parse(readFileSync(path, 'utf8'))
  }

  return {
    list: () => all().map((server) => ({ server, status: conns.get(server.id)?.status ?? { state: 'stopped' } })),

    save,

    authStatus(id) {
      const server = get(id)
      if (!server) throw new Error('Connector not found')
      return oauth?.status(server) ?? { state: 'not-connected', canSignIn: false, message: 'Secure browser sign-in is unavailable.' }
    },

    async authorize(id) {
      const server = get(id)
      if (!server) throw new Error('Connector not found')
      if (!oauth) throw new Error('Secure browser sign-in is unavailable.')
      const request = Symbol('authorization')
      authorizations.set(id, request)
      try {
        const status = await oauth.authorize(server)
        if (status.state !== 'connecting' && authorizations.get(id) === request) authorizations.delete(id)
        return status
      } catch (error) {
        if (authorizations.get(id) === request) authorizations.delete(id)
        throw error
      }
    },

    cancelAuth(id) { authorizations.delete(id); oauth?.cancel(id) },

    async disconnect(id) {
      const server = get(id)
      if (!server) throw new Error('Connector not found')
      authorizations.delete(id)
      oauth?.forget(id)
      await stop(id, true)
      save({ ...server, enabled: false })
      return oauth?.status(server) ?? { state: 'not-connected', canSignIn: false }
    },

    delete(id) {
      authorizations.delete(id)
      oauth?.forget(id)
      void stop(id)
      conns.delete(id)
      db.prepare('delete from mcp_servers where id = ?').run(id)
      let touched = false
      for (const bot of deps.store.bots.list()) {
        if (bot.mcpServerIds !== 'all' && bot.mcpServerIds.includes(id)) {
          deps.store.bots.update(bot.id, { mcpServerIds: bot.mcpServerIds.filter((s) => s !== id) })
          touched = true
        }
      }
      if (touched) bus.emit('bots:changed', { bots: deps.store.bots.list() })
      changed()
    },

    async restart(id) {
      if (!get(id)) throw new Error('Connector not found')
      const c = conn(id)
      const stopping = stop(id)
      const generation = c.generation
      await stopping
      if (generation !== c.generation) return c.status
      c.attempts = 0
      try {
        await start(id)
      } catch {
        // the status carries the error
      }
      return c.status
    },

    async tools(id, cacheOnly = false) {
      const server = get(id)
      if (!server) throw new Error('Connector not found')
      const c = cacheOnly ? conns.get(id) : await ensure(id, true)
      if (!c || (cacheOnly && (!server.enabled || !c.client || c.status.state !== 'ready' || c.destinationRevision !== revisionFor(server)))) {
        throw new Error('This connection has no current tool list.')
      }
      return c.tools.map((t) => ({
        name: t.name,
        description: t.description ?? t.title ?? '',
        disabled: server.disabledTools.includes(t.name),
        ...(cacheOnly && { toolKey: mcpToolName(id, t.name, c.destinationRevision) })
      }))
    },

    import(source: McpImportSource, json?: string) {
      let found: McpServerInput[]
      switch (source) {
        case 'claude':
          found = importFile(join(deps.homeDir, '.claude.json'), 'Claude Code', parseClaudeConfig)
          break
        case 'codex':
          found = importFile(join(deps.homeDir, '.codex', 'config.toml'), 'Codex', parseCodexConfig)
          break
        case 'cursor':
          found = importFile(join(deps.homeDir, '.cursor', 'mcp.json'), 'Cursor', parseCursorConfig)
          break
        case 'json':
          found = parseMcpJson(json ?? '')
          break
        default:
          throw new Error(`Unknown import source "${String(source)}"`)
      }
      // Never overwrite a connector the user already has; skip same-named ones.
      const taken = new Set(all().map((s) => s.name.toLowerCase()))
      const created: McpServerConfig[] = []
      for (const input of found) {
        if (taken.has(input.name.toLowerCase())) continue
        try {
          created.push(save(input))
          taken.add(input.name.toLowerCase())
        } catch (err) {
          console.warn(`[mcp] skipped ${input.name}:`, err instanceof Error ? err.message : err)
        }
      }
      return created
    },

    toolsForBot: (bot, cacheOnly) => toolsFor(serversForBot(bot), cacheOnly),

    allTools: cacheOnly => toolsFor(all().filter((s) => s.enabled), cacheOnly),

    instructionsForBot(bot, admitted) {
      const servers = serversForBot(bot)
      const current = new Map(servers.map(server => [server.id, server]))
      const catalogs = new Map<Id, Map<string, string>>()
      const changed = () => new Error('A connector changed before sending. Review its access before trying again.')
      for (const tool of admitted ?? []) {
        const server = tool.serverId && current.get(tool.serverId)
        if (!server || !tool.remoteName || server.disabledTools.includes(tool.remoteName)) throw changed()
        const live = conns.get(server.id)
        if (!live?.client || live.status.state !== 'ready' || live.destinationRevision !== tool.destinationRevision) throw changed()
        if (!catalogs.has(server.id)) {
          if (revisionFor(server) !== tool.destinationRevision) throw changed()
          catalogs.set(server.id, new Map(live.tools.map(t => [t.name, t.contractRevision])))
        }
        if (!tool.contractRevision || catalogs.get(server.id)!.get(tool.remoteName) !== tool.contractRevision) throw changed()
      }
      const blocks: string[] = []
      for (const server of servers) {
        if (admitted && !catalogs.has(server.id)) continue
        const parts = [conns.get(server.id)?.instructions?.trim(), server.customInstructions.trim()].filter(Boolean)
        if (parts.length) blocks.push(`## Connector: ${server.name}\n${parts.join('\n\n')}`)
      }
      return blocks.join('\n\n')
    },

    async shutdown() {
      authorizations.clear()
      oauth?.shutdown()
      await Promise.all([...conns.keys()].map((id) => stop(id)))
    }
  }
}
