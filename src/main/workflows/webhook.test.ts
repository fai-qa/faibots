import { afterEach, expect, it, vi } from 'vitest'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { createHarness } from '../agent/testing/fakes'
import { createMcpHost } from '../mcp/host'
import { createWebhookServer } from '../routines/webhook-server'
import { createWorkflowService } from './service'
import { decodeWorkflow, encodeWorkflow } from '@shared/workflow-transfer'

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn() })

it('delivers one authenticated event into a real connector call, approval, review and durable result', async () => {
  const h = createHarness(), { store, bus, dataDir, mcp, approvals } = h.services
  cleanup.push(() => h.cleanup(), () => h.runtime.shutdown())
  const calls: unknown[] = []
  const host = createMcpHost({ db: store.db, store, bus, homeDir: dataDir, connector: async (_config, createClient) => {
    const source = new Server({ name: 'delivery-fixture', version: '1' }, { capabilities: { tools: {} } })
    source.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'lookup_delivery', inputSchema: { type: 'object', properties: { order: { type: 'string' } } } }] }))
    source.setRequestHandler(CallToolRequestSchema, async req => {
      calls.push(req.params.arguments)
      return { content: [{ type: 'text', text: 'Dispatch checked' }] }
    })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await source.connect(b)
    const client = createClient()
    await client.connect(a)
    return { client }
  } })
  cleanup.push(() => host.shutdown())
  mcp.toolsForBot = host.toolsForBot
  const connected = host.save({ name: 'Dispatch desk', transport: 'stdio', command: 'fixture', args: [], env: {}, enabled: true, disabledTools: [], customInstructions: '' })
  const bot = h.bot('Dispatch', { mcpServerIds: [connected.id] })
  await host.tools(connected.id)
  const tool = (await host.tools(connected.id, true))[0]!.toolKey!
  h.engine.script(bot.handle, async api => {
    const result = await api.tool(tool, { order: 'TEST-28' })
    const output = result.content[0]
    if (output?.type === 'text') api.say(output.text)
  })
  let service = createWorkflowService(store, h.runtime, host)
  cleanup.push(() => service.shutdown())
  const flow = service.save({ name: 'Track dispatch', steps: [
    { kind: 'task', id: 'lookup', name: 'Check shipment', botId: bot.id, prompt: 'Look up this shipment using lookup_delivery.',
      requiredTool: { connection: connected.name, name: 'lookup_delivery', binding: { serverId: connected.id, toolKey:tool } } },
    { kind: 'review', id: 'review', name: 'Approve dispatch' }
  ] })
  const server = createWebhookServer({ triggerWorkflow: (...args) => service.webhook.deliver(...args),
    triggerWebhook: () => { throw new Error('unexpected routine') } })
  cleanup.push(() => server.close())
  let port = 0
  for (let n = 0; n < 5; n++) {
    port = 40_000 + Math.floor(Math.random() * 20_000)
    if ((await server.listen(port)).listening) break
  }
  expect(server.status().listening).toBe(true)
  store.settings.update({ webhooks: { enabled: true, port } })
  const url = `http://127.0.0.1:${port}/workflows/${flow.id}/run`
  const post = (token: string, key: string, body = 'Order TEST-28', extra = {}) => fetch(url, {
    method: 'POST', headers: { Authorization: 'Bearer '+token, 'Idempotency-Key': key, ...extra }, body
  })
  const { token, workflow } = service.webhook.configure({ id: flow.id, revision: flow.revision, action: 'enable' })
  expect(workflow.webhookEnabled).toBe(true)
  expect(JSON.stringify(service.list())).not.toContain(token)
  const file = encodeWorkflow(workflow, [bot])
  expect(file).not.toContain(token)
  expect(file).not.toMatch(/webhook|127\.0\.0\.1|TEST-28|Idempotency-Key/i)
  const imported = decodeWorkflow(JSON.stringify({ ...JSON.parse(file), webhookEnabled: true, token }), [bot])
  expect(file).not.toContain(tool)
  expect(file).not.toContain(connected.id)
  const localCopy = service.save(imported)
  expect(localCopy.webhookEnabled).toBeUndefined()
  expect(() => service.start(localCopy.id,localCopy.revision,'demo')).toThrow(/Bind the required tool/)
  expect(store.db.prepare('select webhook_token_hash as hash from workflows where id=?').get(flow.id)?.hash).toMatch(/^[0-9a-f]{64}$/)
  expect((await post('incorrect', 'e1')).status).toBe(401)
  expect((await post(token!, '')).status).toBe(400)
  expect((await post(token!, 'e1', 'sample', { Origin: 'https://example.test' })).status).toBe(403)
  const response = await post(token!, 'e1')
  expect(response.status).toBe(202)
  const accepted = await response.json() as { runId: string }
  expect(await (await post(token!, 'e1')).json()).toMatchObject({ runId: accepted.runId })
  expect((await post(token!, 'e1', 'different')).status).toBe(409)
  expect((await post(token!, 'e2')).status).toBe(409)
  await vi.waitFor(() => expect(store.entries.pendingApprovals()).toHaveLength(1))
  expect(calls).toHaveLength(0)
  approvals.resolve(store.entries.pendingApprovals()[0]!.approval!.approvalId, 'allow_once')
  await service.idle()
  const waiting = service.run(accepted.runId)
  expect(waiting).toMatchObject({ input: 'Order TEST-28', via: 'webhook', status: 'waiting', output: 'Dispatch checked' })
  expect(waiting.receipts[0]?.toolCalls).toEqual([{ name: tool, status: 'done', count: 1 }])
  expect(h.engine.turns[0]?.newTexts.join(' ')).toContain('Order TEST-28')
  expect(calls).toEqual([{ order: 'TEST-28' }])
  service.review(accepted.runId, 'review', true)
  await service.idle()
  await service.shutdown()
  service = createWorkflowService(store, h.runtime, host)
  expect(service.run(accepted.runId)).toMatchObject({ via: 'webhook', status: 'completed', output: 'Dispatch checked' })
  expect(service.recent(flow.id)[0]).toMatchObject({id:accepted.runId, via:'webhook'})
  store.settings.update({ background: { ...store.settings.get().background, routinesPaused: true } })
  expect((await post(token!, 'new-event-while-paused')).status).toBe(409)
  expect(await (await post(token!, 'e1')).json()).toMatchObject({ runId: accepted.runId })
  expect(service.recent(flow.id)).toHaveLength(1)
  store.settings.update({ background: { ...store.settings.get().background, routinesPaused: false } })
  expect(await (await post(token!, 'e1')).json()).toMatchObject({ runId: accepted.runId })
  expect(calls).toHaveLength(1)
  const rotated = service.webhook.configure({ id: flow.id, revision: workflow.revision, action: 'rotate' })
  expect((await post(token!, 'e1')).status).toBe(401)
  expect((await post(rotated.token!, 'e1')).status).toBe(202)
  service.webhook.configure({ id: flow.id, revision: rotated.workflow.revision, action: 'disable' })
  expect((await post(rotated.token!, 'e1')).status).toBe(401)
  expect(service.recent(flow.id)).toHaveLength(1)
  h.engine.script(bot.handle, api => api.say('I say this shipment was checked'))
  const skipped = service.start(flow.id, service.list().find(item => item.id === flow.id)!.revision, 'Different order')
  await service.idle()
  expect(service.run(skipped.id)).toMatchObject({ status:'failed', receipts: [{status:'failed',detail:expect.stringMatching(/No successful call/)},{status:'skipped'}] })
  expect(calls).toHaveLength(1)
  h.engine.script(bot.handle, async api => { await api.tool(tool, { order: 'TEST-29' }); api.say('The bot claims success.') })
  const denied = service.start(flow.id, skipped.revision, 'Unapproved order')
  await vi.waitFor(() => expect(store.entries.pendingApprovals()).toHaveLength(1))
  approvals.resolve(store.entries.pendingApprovals()[0]!.approval!.approvalId, 'deny')
  await service.idle()
  expect(service.run(denied.id)).toMatchObject({status:'failed', receipts:[{status:'failed',toolCalls:[{name:tool,status:'denied',count:1}]},{status:'skipped'}]})
  expect(calls).toHaveLength(1)
  store.bots.update(bot.id, { mcpServerIds: [] })
  const revoked = service.start(flow.id, skipped.revision, 'Last order')
  await service.idle()
  expect(service.run(revoked.id).receipts[0]?.detail).toMatch(/does not have permission/)
  store.bots.update(bot.id, { mcpServerIds: [connected.id] })
  host.save({...connected,command:'different-destination'})
  const repointed = service.start(flow.id, skipped.revision, 'Changed service')
  await service.idle()
  expect(service.run(repointed.id).receipts[0]?.detail).toMatch(/unavailable or its connection changed/)
  expect(h.engine.turns).toHaveLength(3)
})
