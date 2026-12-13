import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createHarness, createTestServices, type Harness } from '../agent/testing/fakes'
import { createToolBridge } from '../mcp/bridge'

const question = 'Which report period should I use?'
const options = ['Weekly', 'Monthly']
describe('in-chat questions', () => {
  let h: Harness
  let chat: string
  beforeEach(() => {
    h = createHarness()
    const bot = h.bot('Analyst')
    chat = h.runtime.openDm(bot.id).id
    h.engine.script(bot.handle, async api => {
      const result = await api.tool('ask_user', { question, options })
      if (!api.turn.signal.aborted) api.say(JSON.stringify(result.content))
    })
  })
  afterEach(async () => { await h.runtime.shutdown(); h.cleanup() })

  const entries = () => h.services.store.entries.since(chat, 0)
  const ask = async () => vi.waitFor(() => {
    const card = entries().find(e => e.meta?.userQuestion?.status === 'pending')
    expect(card).toBeDefined()
    return card!
  })

  it.each(['Weekly', 'Last four complete delivery weeks'])('resumes exactly the requesting turn with %s', async answer => {
    const run = h.send(chat, 'Prepare a report and ask for the period.')
    const card = await ask()
    const info = card.meta!.userQuestion!
    expect(info.options).toEqual(options)
    expect(h.runtime.liveStates()).toContainEqual(expect.objectContaining({ phase: 'waiting', conversationId: chat, activity: 'Waiting for your answer' }))
    expect(() => h.services.questions.respond({ questionId: info.id, action: 'answer', text: '  ' })).toThrow()
    expect(entries().find(e => e.id === card.id)?.meta?.userQuestion?.status).toBe('pending')
    h.services.questions.respond({ questionId: info.id, action: 'answer', text: answer })
    expect(() => h.services.questions.respond({ questionId: info.id, action: 'answer', text: 'different' })).toThrow('already closed')
    await run
    expect(h.engine.turns).toHaveLength(1)
    const transcript = entries()
    expect(transcript.find(e => e.id === card.id)?.meta?.userQuestion?.status).toBe('answered')
    expect(transcript.filter(e => e.replyToId === card.id)).toMatchObject([{ text: answer, author: { kind: 'user' } }])
    expect(transcript.at(-1)).toMatchObject({ author: card.author, meta: { turnId: card.meta!.turnId } })
    expect(transcript.at(-1)?.text).toContain(answer)
    expect(h.runtime.liveStates().some(s => s.phase === 'waiting')).toBe(false)
  })

  it.each(['dismissed', 'interrupted'] as const)('closes a %s question without creating an answer', async status => {
    const run = h.send(chat, 'Ask me to choose.')
    const card = await ask()
    if (status === 'dismissed') h.services.questions.respond({ questionId: card.meta!.userQuestion!.id, action: 'dismiss' })
    else h.runtime.stop(chat)
    await run
    expect(entries().find(e => e.id === card.id)?.meta?.userQuestion?.status).toBe(status)
    expect(entries().some(e => e.replyToId === card.id)).toBe(false)
    expect(() => h.services.questions.respond({ questionId: card.meta!.userQuestion!.id, action: 'answer', text: 'Late' })).toThrow()
  })

  it('expires a persisted orphan before accepting answers after startup', () => {
    const id = '5a889098-774f-4c70-964d-af481db787de'
    const homeDir = mkdtempSync(join(tmpdir(), 'faibots-question-restart-'))
    const file = { homeDir, databasePath: join(homeDir, 'faibots.db') }
    try {
      const first = createTestServices(file)
      let staleId: string
      try {
        const bot = first.store.bots.create({ name: 'Analyst' })
        const dm = first.store.conversations.create({ title: '', kind: 'dm', botIds: [bot.id] })
        staleId = first.store.entries.append({
          kind: 'message', conversationId: dm.id, text: question, author: { kind: 'bot', botId: bot.id },
          meta: { turnId: 'earlier-process', userQuestion: { id, status: 'pending', options } },
          attachments: [], mentions: [], mentionsEveryone: false, isStreaming: false
        }).id
      } finally { first.cleanup() }
      const fresh = createTestServices(file)
      try {
        expect(fresh.store.entries.get(staleId)?.meta?.userQuestion?.status).toBe('interrupted')
        expect(() => fresh.questions.respond({ questionId: id, action: 'answer', text: 'Weekly' })).toThrow()
      } finally { fresh.cleanup() }
    } finally { rmSync(homeDir, { recursive: true, force: true }) }
  })

  it('keeps project questions scoped and closes them if access is withdrawn before an answer', async () => {
    const conversation = h.services.store.conversations.get(chat)!
    const bot = h.services.store.bots.get(conversation.botIds[0]!)!
    let granted = true
    const ctx = { bot, conversation, turnId: 'isolated', callId: 'question', signal: new AbortController().signal,
      chain: [], inGroup: false, workspaceDir: h.services.dataDir, projectScoped: true, selectedResultAvailable: () => granted }
    const run = h.services.questions.tool.execute({ question: 'Check sk-secret-value?', options: ['sk-secret-value'] }, ctx)
    const card = await ask()
    expect(card.meta?.projectScoped).toBe(true)
    expect(card.text).not.toContain('sk-secret-value')
    expect(card.meta?.userQuestion?.options).toEqual(['«secret:KEY»'])
    granted = false
    h.services.questions.respond({ questionId: card.meta!.userQuestion!.id, action: 'answer', text: 'private answer' })
    expect((await run).content).toEqual([{ type: 'text', text: '{"status":"interrupted"}' }])
    expect(entries().some(e => e.text === 'private answer')).toBe(false)
  })

  it('returns a real interactive reply over the same scoped MCP transport used by Codex', async () => {
    const conversation = h.services.store.conversations.get(chat)!
    const bot = h.services.store.bots.get(conversation.botIds[0]!)!
    const ctx = { bot, conversation, turnId: 'codex-turn', signal: new AbortController().signal, chain: [], inGroup: false, workspaceDir: h.services.dataDir }
    const bridge = createToolBridge({ registry: h.services.tools })
    const endpoint = await bridge.open({ ...ctx, admittedTools: new Set(['ask_user']) })
    const client = new Client({ name: 'question-test', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(endpoint.url), { requestInit: { headers: endpoint.headers } }))
      expect((await client.listTools()).tools.map(t => t.name)).toEqual(['ask_user'])
      const run = client.callTool({ name: 'ask_user', arguments: { question } })
      const card = await ask()
      h.services.questions.respond({ questionId: card.meta!.userQuestion!.id, action: 'answer', text: 'Custom period' })
      expect((await run).content).toEqual([{ type: 'text', text: JSON.stringify({ status: 'answered', answer: 'Custom period' }) }])
      expect((await h.services.tools.forTurn({ ...ctx, interactive: false })).some(t => t.name === 'ask_user')).toBe(false)
    } finally { endpoint.close(); await client.close(); await bridge.shutdown() }
  })
})
