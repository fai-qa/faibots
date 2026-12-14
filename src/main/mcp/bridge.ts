// ToolBridge: FaiBots's own tools (memory, skills, send_to_agent, …) served as a local MCP server,
// so external engines (Claude Code, Codex) can call them. One HTTP server on 127.0.0.1 with a
// random port; each turn gets its own bearer token, and the token decides which bot and
// conversation the tools run as. Stateless Streamable HTTP: one MCP server object per request.

import { randomBytes, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { ToolBridge, ToolContext, ToolDefinition, ToolRegistry, ToolResult } from '../contracts'
import { checkSelectedOutput, selectionAvailable } from '../tools/selected-result'

const PATH = '/mcp'
const CONNECTOR_PATH = PATH + '/apps'

type TurnContext = Omit<ToolContext, 'callId'>
type TurnEndpoint = {
  ctx: TurnContext
  connectors: Parameters<ToolBridge['open']>[1]
  revoke: AbortController
}

function toMcpResult(result: ToolResult) {
  return {
    content: result.content.map((c) =>
      c.type === 'text' ? { type: 'text' as const, text: c.text } : { type: 'image' as const, data: c.dataBase64, mimeType: c.mediaType }
    ),
    ...(result.isError && { isError: true })
  }
}

function sendJson(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }))
}

export function createToolBridge(deps: { registry: ToolRegistry }): ToolBridge {
  const turns = new Map<string, TurnEndpoint>()
  let http: HttpServer | undefined
  let listening: Promise<number> | undefined

  const toolsFor = async ({ ctx, connectors }: TurnEndpoint, apps: boolean) => {
    const bot = connectors ? connectors.currentBot() : ctx.bot
    const exposed = new Map<string, ToolDefinition>()
    if (!bot || bot.id !== ctx.bot.id || ctx.signal.aborted) return exposed
    // A bridge listing rechecks the turn's existing tools. It must not start
    // services added after the model received its initial tool set.
    const current = await deps.registry.forTurn({ ...ctx, bot, cacheOnly: true })
    if (ctx.signal.aborted || !selectionAvailable(ctx)) return exposed
    if (!apps) {
      for (const tool of current) {
        if (!tool.name.startsWith('mcp__') && (!ctx.admittedTools || ctx.admittedTools.has(tool.name))) exposed.set(tool.name, tool)
      }
      return exposed
    }
    const available = new Map(current.map(tool => [tool.name, tool]))
    for (const [alias, offered] of connectors?.tools ?? []) {
      const pin = ctx.mcpTools?.get(offered.name)
      const live = available.get(offered.name)
      if (ctx.admittedTools?.has(offered.name) && pin && live?.source === 'mcp' &&
          offered.serverId === pin.serverId && live.serverId === pin.serverId &&
          offered.remoteName === pin.remoteName && live.remoteName === pin.remoteName &&
          offered.destinationRevision === pin.destinationRevision && live.destinationRevision === pin.destinationRevision &&
          offered.contractRevision === pin.contractRevision && live.contractRevision === pin.contractRevision) exposed.set(alias, offered)
    }
    return exposed
  }

  const mcpServerFor = (endpoint: TurnEndpoint, apps: boolean) => {
    const { ctx } = endpoint
    const server = new Server({ name: 'faibots', version: '0.1.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [...await toolsFor(endpoint, apps)].map(([name, t]) => ({
        name,
        description: t.description,
        inputSchema: t.inputSchema as { type: 'object'; [k: string]: unknown }
      }))
    }))
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const { name, arguments: args } = request.params
      const offered = (await toolsFor(endpoint, apps)).get(name)
      if (!offered) {
        if (apps && endpoint.connectors?.tools.has(name)) return {
          content: [{ type: 'text' as const, text: 'This connector tool is no longer available for this turn. Check the bot’s current access.' }],
          isError: true, _meta: { 'faibots/status': 'denied' }
        }
        return { content: [{ type: 'text' as const, text: `Unknown tool "${name}".` }], isError: true }
      }
      const reply = await deps.registry.execute(offered.name, args ?? {}, {
        ...ctx,
        callId: randomUUID(),
        signal: AbortSignal.any([ctx.signal, extra.signal])
      })
      const result = checkSelectedOutput(ctx, reply)
      return { ...toMcpResult(result), ...(apps && result.isError && { _meta: { 'faibots/status': result.outcome ?? 'error' } }) }
    })
    return server
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const apps = url.pathname === CONNECTOR_PATH
    if (url.pathname !== PATH && !apps) return sendJson(res, 404, 'Not found')
    const token = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1]?.trim()
    const endpoint = token ? turns.get(token) : undefined
    if (!endpoint || endpoint.ctx.signal.aborted) return sendJson(res, 401, 'Unauthorized')
    if (apps && !endpoint.connectors) return sendJson(res, 404, 'Not found')
    // Stateless server: no standalone SSE stream and no sessions to delete.
    if (req.method !== 'POST') return sendJson(res, 405, 'Method not allowed')

    const server = mcpServerFor(endpoint, apps)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.on('close', () => {
      void transport.close()
      void server.close()
    })
    await server.connect(transport)
    await transport.handleRequest(req, res)
  }

  const ensureListening = (): Promise<number> => {
    if (listening) return listening
    listening = new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        handle(req, res).catch((err) => {
          console.error('[bridge] request failed:', err instanceof Error ? err.message : err)
          if (!res.headersSent) sendJson(res, 500, 'Internal error')
          else res.end()
        })
      })
      server.once('error', (err) => {
        listening = undefined
        reject(err)
      })
      server.listen(0, '127.0.0.1', () => {
        http = server
        resolve((server.address() as AddressInfo).port)
      })
    })
    return listening
  }

  return {
    async open(ctx, connectors) {
      const port = await ensureListening()
      const token = randomBytes(32).toString('base64url')
      const revoke = new AbortController()
      turns.set(token, { ctx: { ...ctx, signal: AbortSignal.any([ctx.signal, revoke.signal]) }, connectors, revoke })
      const origin = `http://127.0.0.1:${port}`
      return {
        url: origin + PATH,
        ...(connectors?.tools.size && { connectorUrl: origin + CONNECTOR_PATH }),
        headers: { Authorization: `Bearer ${token}` },
        close: () => {
          turns.delete(token)
          revoke.abort()
        }
      }
    },

    async shutdown() {
      for (const entry of turns.values()) entry.revoke.abort()
      turns.clear()
      const server = http
      http = undefined
      listening = undefined
      if (!server) return
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
    }
  }
}
