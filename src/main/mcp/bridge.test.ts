import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Bot, Conversation } from '@shared/domain'
import type { ApprovalService, ToolBridge, ToolContext, ToolDefinition, ToolRegistry } from '../contracts'
import { defineTool, textResult } from '../tools/define'
import { createToolRegistry } from '../tools/registry'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { createApprovalService } from '../tools/approvals'
import { createToolBridge } from './bridge'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileTools } from '../tools/builtin/files'

describe('ToolBridge', () => {
  let store: PlatformStore
  let registry: ToolRegistry
  let approvals: ApprovalService
  let connectors: ToolDefinition[]
  let bridge: ToolBridge
  let bot: Bot
  let conversation: Conversation
  let calls: { name: string; botId: string; conversationId: string; text: string }[]

  const connect = async (url: string, headers: Record<string, string>) => {
    const client = new Client({ name: 'test-engine', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }))
    return client
  }

  beforeEach(() => {
    store = openStore(':memory:', { homeDir: '/tmp' })
    const bus = fakeBus()
    calls = []
    approvals = createApprovalService({ store, bus })
    connectors = [{ ...whoami('mcp__ext__thing'), source: 'mcp', serverId: 'ext', remoteName: 'read_note', defaultPermission: 'ask' }]
    registry = createToolRegistry({
      store,
      bus,
      approvals,
      secrets: { redact: (t) => t },
      mcp: {
        toolsForBot: async (bot) => connectors.filter(tool => bot.mcpServerIds === 'all' || bot.mcpServerIds.includes(tool.serverId!)),
        allTools: async () => []
      }
    })
    function whoami(name: string) {
      return defineTool({
        name,
        description: 'Say who is calling',
        schema: z.object({ text: z.string() }),
        source: 'faibots',
        defaultPermission: 'always',
        activityLabel: 'Checking',
        execute: async (input, ctx) => {
          calls.push({ name, botId: ctx.bot.id, conversationId: ctx.conversation.id, text: input.text })
          return textResult(`${ctx.bot.name} in ${ctx.conversation.id}: ${input.text}`)
        }
      })
    }
    registry.register(whoami('whoami'))
    registry.register({ ...whoami('group_only'), isAvailable: (c) => c.inGroup })
    bridge = createToolBridge({ registry })
    bot = store.bots.create({ name: 'Coder' })
    conversation = store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
  })
  afterEach(async () => {
    await bridge.shutdown()
    store.close()
  })

  const turn = (): Omit<ToolContext, 'callId'> => ({
    bot, conversation, turnId: 'turn-1', signal: new AbortController().signal, chain: [], inGroup: false, workspaceDir: '/tmp/ws'
  })

  it('keeps workspace paths off the wire for relative file operations and errors', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'private-bridge-'))
    for (const def of fileTools({ homeDir: folder, skillDirsForBot: () => [] })) registry.register(def)
    const endpoint = await bridge.open({ ...turn(), workspaceDir: folder })
    const client = await connect(endpoint.url, endpoint.headers)
    try {
      const path = 'sample.txt'
      const write = await client.callTool({ name: 'write_file', arguments: { path, content: 'sentinel' } })
      const read = await client.callTool({ name: 'read_file', arguments: { path } })
      const unavailable = await client.callTool({ name: 'write_file', arguments: { path: path + '/child', content: 'other' } })
      expect(JSON.stringify(write.content)).toContain('to sample.txt.')
      expect(JSON.stringify(read.content)).toContain('sentinel')
      expect(unavailable.isError).toBe(true)
      expect(JSON.stringify([write, read, unavailable])).not.toContain('private-bridge-')
    } finally {
      await client.close()
      endpoint.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('withholds a result if its project is withdrawn while a tool runs', async () => {
    let available = true
    registry.register(defineTool({
      name: 'delayed_result', description: 'Read reviewed input', source: 'faibots',
      schema: z.object({}), defaultPermission: 'always', activityLabel: 'Reading',
      execute: async () => {
        await Promise.resolve()
        available = false
        return textResult('previously-authorized-contents')
      }
    }))
    const endpoint = await bridge.open({ ...turn(), selectedResultAvailable: () => available })
    const client = await connect(endpoint.url, endpoint.headers)
    try {
      const result = await client.callTool({ name: 'delayed_result', arguments: {} })
      expect(available).toBe(false)
      expect(result.isError).toBe(true)
      expect(JSON.stringify(result)).not.toContain('previously-authorized-contents')
      expect((await client.listTools()).tools).toEqual([])
    } finally {
      await client.close()
      endpoint.close()
    }
  })

  it('serves the turn\'s tools (minus MCP ones) on 127.0.0.1 and runs them as that bot', async () => {
    const endpoint = await bridge.open(turn())
    expect(endpoint.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/)
    expect(endpoint.headers.Authorization).toMatch(/^Bearer .{40,}$/)

    const client = await connect(endpoint.url, endpoint.headers)
    const { tools } = await client.listTools()
    expect(tools.map((t) => t.name)).toEqual(['whoami'])
    expect(tools[0]!.inputSchema).toMatchObject({ type: 'object', properties: { text: { type: 'string' } } })

    const result = await client.callTool({ name: 'whoami', arguments: { text: 'hello' } })
    expect(result.content).toEqual([{ type: 'text', text: `Coder in ${conversation.id}: hello` }])
    expect(calls).toEqual([{ name: 'whoami', botId: bot.id, conversationId: conversation.id, text: 'hello' }])

    const hidden = await client.callTool({ name: 'mcp__ext__thing', arguments: { text: 'x' } })
    expect(hidden.isError).toBe(true)
    const invalid = await client.callTool({ name: 'whoami', arguments: { text: 5 } })
    expect(invalid.isError).toBe(true)
    await client.close()
  })

  it('rejects unknown tokens and revokes a token on close', async () => {
    const endpoint = await bridge.open(turn())
    await expect(connect(endpoint.url, { Authorization: 'Bearer nope' })).rejects.toThrow()
    await expect(connect(endpoint.url, {})).rejects.toThrow()
    endpoint.close()
    await expect(connect(endpoint.url, endpoint.headers)).rejects.toThrow()
  })

  const openConnector = () => {
    const tool = connectors[0]!
    const ctx = { ...turn(), admittedTools: new Set([tool.name, 'whoami']),
      mcpTools: new Map([[tool.name, { serverId: tool.serverId!, remoteName: tool.remoteName! }]]) }
    return bridge.open(ctx, { tools: new Map([['read_note', tool]]), currentBot: () => store.bots.get(bot.id) })
  }

  it('isolates the granted connector alias and applies the real approval to its pinned identity', async () => {
    const endpoint = await openConnector()
    const app = await connect(endpoint.connectorUrl!, endpoint.headers)
    const base = await connect(endpoint.url, endpoint.headers)
    expect((await base.listTools()).tools.map(t => t.name)).toEqual(['whoami'])
    expect((await app.listTools()).tools.map(t => t.name)).toEqual(['read_note'])
    for (const name of ['whoami', connectors[0]!.name]) expect((await app.callTool({ name })).isError).toBe(true)
    expect((await base.callTool({ name: 'read_note' })).isError).toBe(true)
    const request = { name: 'read_note', arguments: { text: 'fixture' } }
    const allow = app.callTool(request)
    await vi.waitFor(() => expect(store.entries.pendingApprovals()).toHaveLength(1))
    const card = store.entries.pendingApprovals()[0]!
    expect(card).toMatchObject({ conversationId: conversation.id, approval: { toolName: connectors[0]!.name } })
    expect(calls).toEqual([])
    approvals.resolve(card.approval!.approvalId, 'allow_once')
    expect((await allow).isError).toBeFalsy()
    expect(calls).toHaveLength(1)
    const revoked = app.callTool(request)
    await vi.waitFor(() => expect(store.entries.pendingApprovals()).toHaveLength(1))
    store.bots.update(bot.id, { mcpServerIds: [] })
    expect((await app.listTools()).tools).toEqual([])
    approvals.resolve(store.entries.pendingApprovals()[0]!.approval!.approvalId, 'allow_once')
    expect((await revoked).isError).toBe(true)
    expect(calls).toHaveLength(1)
    await app.close()
    await base.close()
  })

  it('rejects late grants, permission changes, identity replacements and tokens from another turn', async () => {
    const endpoint = await openConnector()
    const app = await connect(endpoint.connectorUrl!, endpoint.headers)
    const original = connectors[0]!
    connectors.push({ ...original, name: 'mcp__other__new', serverId: 'other' })
    expect((await app.listTools()).tools.map(t => t.name)).toEqual(['read_note'])
    registry.setPermission(original.name, 'never', bot.id)
    expect((await app.listTools()).tools).toEqual([])
    registry.setPermission(original.name, 'always', bot.id)
    connectors[0] = { ...original, serverId: 'other' }
    expect((await app.listTools()).tools).toEqual([])
    expect((await app.callTool({ name: 'read_note' })).isError).toBe(true)
    const other = await bridge.open(turn())
    await expect(connect(endpoint.connectorUrl!, other.headers)).rejects.toThrow()
    expect(calls).toEqual([])
    await app.close()
  })

  it('expires an outstanding connector approval when its turn endpoint closes', async () => {
    const endpoint = await openConnector()
    const app = await connect(endpoint.connectorUrl!, endpoint.headers)
    const pending = app.callTool({ name: 'read_note', arguments: { text: 'fixture' } })
    await vi.waitFor(() => expect(store.entries.pendingApprovals()).toHaveLength(1))
    endpoint.close()
    expect((await pending).isError).toBe(true)
    expect(store.entries.pendingApprovals()).toEqual([])
    expect(calls).toEqual([])
    await app.close()
  })

  it('keeps concurrent turns apart', async () => {
    const other = store.bots.create({ name: 'Reviewer' })
    const otherConv = store.conversations.create({ kind: 'dm', title: '', botIds: [other.id] })
    const a = await bridge.open(turn())
    const b = await bridge.open({ ...turn(), bot: other, conversation: otherConv, inGroup: true })
    expect(new URL(a.url).port).toBe(new URL(b.url).port)
    const clientB = await connect(b.url, b.headers)
    expect((await clientB.listTools()).tools.map((t) => t.name)).toEqual(['whoami', 'group_only'])
    await clientB.callTool({ name: 'whoami', arguments: { text: 'b' } })
    const clientA = await connect(a.url, a.headers)
    await clientA.callTool({ name: 'whoami', arguments: { text: 'a' } })
    expect(calls.map((c) => [c.botId, c.text])).toEqual([[other.id, 'b'], [bot.id, 'a']])
    await clientA.close()
    await clientB.close()
  })
})
