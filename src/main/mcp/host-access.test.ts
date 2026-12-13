import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { openStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { createMcpHost } from './host'

it('inspects only a current ready connection, using the same policy identities as the runtime', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'faibots-tool-inspection-'))
  const store = openStore(':memory:', { homeDir: dir })
  const starts: string[] = []
  const peer = new Server({ name: 'fixture', version: '1' }, { capabilities: { tools: {} } })
  peer.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: ['search', 'publish'].map(name => ({ name, inputSchema: { type: 'object' as const } }))
  }))
  const host = createMcpHost({ homeDir: dir, db: store.db, store, bus: fakeBus(), connector: async (server, makeClient) => {
    starts.push(server.name)
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = makeClient()
    await Promise.all([peer.connect(serverTransport), client.connect(clientTransport)])
    return { client }
  } })
  try {
    vi.stubEnv('FAIBOTS_ACCESS_FIXTURE', 'first')
    const config = { name: 'Chosen', transport: 'stdio' as const, command: 'fixture', args: ['${FAIBOTS_ACCESS_FIXTURE}'], enabled: true, disabledTools: ['publish'], customInstructions: '' }
    const selected = host.save(config)
    host.save({ ...config, name: 'Unrelated' })
    await expect(host.tools(selected.id, true)).rejects.toThrow('no current tool list')
    expect(starts).toEqual([])
    await host.restart(selected.id)
    const cached = await host.tools(selected.id, true)
    const bot = { ...store.bots.list()[0]!, mcpServerIds: [selected.id] }
    const offered = await host.toolsForBot(bot)
    expect(cached).toHaveLength(2)
    expect(cached.find(tool => tool.name === 'search')?.toolKey).toBe(offered[0]?.name)
    expect(offered).toHaveLength(1)
    expect(cached.find(tool => tool.name === 'publish')?.disabled).toBe(true)
    expect((await host.tools(selected.id))[0]).not.toHaveProperty('toolKey')
    vi.stubEnv('FAIBOTS_ACCESS_FIXTURE', 'replacement')
    await expect(host.tools(selected.id, true)).rejects.toThrow('no current tool list')
    expect(starts).toEqual(['Chosen'])
  } finally {
    vi.unstubAllEnvs()
    await host.shutdown()
    await peer.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
