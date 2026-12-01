import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolContext } from '../contracts'
import { createMemoryService } from '../memory/memory'
import { createSkillService } from '../skills/skills'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { createKnowledgeService } from './service'
import { knowledgeProposalTool } from './tool'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS } from '../store/schema'
import { transaction } from '../store/db'

describe('knowledge suggestions', () => {
  let dir: string, store: PlatformStore, memory: ReturnType<typeof createMemoryService>, skills: ReturnType<typeof createSkillService>, service: ReturnType<typeof createKnowledgeService>
  const initialize = () => {
    store = openStore(join(dir, 'fixture.db'), { homeDir: dir })
    memory = createMemoryService(store.db)
    skills = createSkillService({ dataDir: join(dir, 'data'), homeDir: dir, store, bus: fakeBus() })
    service = createKnowledgeService({ store, memory, skills })
  }
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'faibots-knowledge-')); initialize() })
  afterEach(() => { vi.restoreAllMocks(); store.close(); rmSync(dir, { recursive: true, force: true }) })

  it('keeps proposals inert until explicit acceptance and makes decisions idempotent across reopen', () => {
    const bot = store.bots.create({ name: 'Fixture' })
    const proposal = service.propose(bot.id, { kind: 'memory-fact', text: 'Fictional preference' })
    expect(memory.list(bot.id)).toEqual([])
    expect(proposal.status).toBe('pending')
    const accepted = service.decide({ botId: bot.id, ids: [proposal.id], decision: 'accept' })[0]!
    expect(accepted.status).toBe('accepted')
    expect(memory.list(bot.id).map(f => f.text)).toEqual(['Fictional preference'])
    store.close(); initialize()
    expect(service.decide({ botId: bot.id, ids: [proposal.id], decision: 'accept' })[0]?.status).toBe('accepted')
    expect(memory.list(bot.id)).toHaveLength(1)
    const rejected = service.propose(bot.id, { kind: 'memory-profile', content: 'Do not apply' })
    expect(service.decide({ botId: bot.id, ids: [rejected.id], decision: 'reject' })[0]?.status).toBe('rejected')
    expect(service.decide({ botId: bot.id, ids: [rejected.id], decision: 'accept' })[0]?.status).toBe('rejected')
    expect(memory.getProfile(bot.id).content).toBe('')
  })

  it('preserves concurrent profile/fact changes while bulk acceptance continues and failed drafts survive reopening', () => {
    const bot = store.bots.create({ name: 'Fixture' })
    memory.setProfile(bot.id, 'Original profile')
    const fact = memory.add({ botId: bot.id, text: 'Original fact', createdBy: 'user' })
    const profile = service.propose(bot.id, { kind: 'memory-profile', content: 'Stale replacement' })
    const update = service.propose(bot.id, { kind: 'memory-fact', factId: fact.id, text: 'Stale fact' })
    const fresh = service.propose(bot.id, { kind: 'memory-fact', text: 'Independent addition' })
    memory.setProfile(bot.id, 'Concurrent profile')
    memory.update(fact.id, { text: 'Concurrent fact' })
    const results = service.decide({ botId: bot.id, ids: [profile.id, update.id, fresh.id], decision: 'accept' })
    expect(results.map(p => p.status)).toEqual(['failed', 'failed', 'accepted'])
    expect(results[0]?.error).toMatch(/current content changed/)
    expect(memory.getProfile(bot.id).content).toBe('Concurrent profile')
    expect(memory.getFact(fact.id)?.text).toBe('Concurrent fact')
    store.close(); initialize()
    expect(service.list(bot.id).find(p => p.id === profile.id)).toMatchObject({ status: 'failed', before: 'Original profile', change: { content: 'Stale replacement' } })
  })

  it('retains a transient failure and accepts it on retry without duplicate facts', () => {
    const bot = store.bots.create({ name: 'Fixture' })
    const suggestion = service.propose(bot.id, { kind: 'memory-fact', text: 'Retry fixture' })
    vi.spyOn(memory, 'add').mockImplementationOnce(() => { throw new Error('Fixture storage unavailable') })
    expect(service.decide({ botId: bot.id, ids: [suggestion.id], decision: 'accept' })[0]).toMatchObject({ status: 'failed', change: { text: 'Retry fixture' } })
    expect(memory.list(bot.id)).toHaveLength(0)
    expect(service.decide({ botId: bot.id, ids: [suggestion.id], decision: 'accept' })[0]?.status).toBe('accepted')
    expect(memory.list(bot.id)).toHaveLength(1)
  })

  it('updates an older fact beyond 100 results through an exact bot-scoped lookup', () => {
    const bot = store.bots.create({ name: 'Many facts' }), other = store.bots.create({ name: 'Other bot' })
    const oldest = memory.add({ botId: bot.id, text: 'Oldest fixture', createdBy: 'user', createdAt: 1000 })
    for (let i = 0; i < 150; i++) memory.add({ botId: bot.id, text: `Recent fixture ${i}`, createdBy: 'user', createdAt: 2000 + i })
    const recent = memory.list(bot.id, { limit: 100 })
    expect(recent.some(f => f.id === oldest.id)).toBe(false)
    vi.spyOn(memory, 'list').mockReturnValue(recent)
    const suggestion = service.propose(bot.id, { kind: 'memory-fact', factId: oldest.id, text: 'Reviewed oldest fixture' })
    expect(suggestion.before).toBe('Oldest fixture')
    expect(() => service.propose(other.id, { kind: 'memory-fact', factId: oldest.id, text: 'Wrong bot' })).toThrow(/another bot/)
    expect(service.decide({ botId: bot.id, ids: [suggestion.id], decision: 'accept' })[0]?.status).toBe('accepted')
    expect(memory.getFact(oldest.id)?.text).toBe('Reviewed oldest fixture')
  })

  it('accepts private skills but refuses stale disk content and edits to another bot or library skill', () => {
    const bot = store.bots.create({ name: 'Fixture' }), other = store.bots.create({ name: 'Other' })
    const created = service.propose(bot.id, { kind: 'skill', name: 'fixture-skill', description: 'Use for fixtures', body: 'Original instructions' })
    expect(skills.list(bot.id)).toHaveLength(0)
    expect(service.decide({ botId: bot.id, ids: [created.id], decision: 'accept' })[0]?.status).toBe('accepted')
    const skill = skills.list(bot.id)[0]!
    const update = service.propose(bot.id, { kind: 'skill', skillId: skill.id, name: skill.name, description: skill.description, body: 'Proposed instructions' })
    writeFileSync(join(skill.dir, 'SKILL.md'), '---\nname: fixture-skill\ndescription: Changed externally\n---\n\nConcurrent disk instructions\n', 'utf8')
    expect(service.decide({ botId: bot.id, ids: [update.id], decision: 'accept' })[0]?.status).toBe('failed')
    expect(skills.get(skill.id).body).toContain('Concurrent disk instructions')
    const foreign = skills.save({ name: 'other-skill', description: 'Other fixture', body: 'Other content', ownerBotId: other.id })
    const library = skills.save({ name: 'library-skill', description: 'Library fixture', body: 'Shared content' })
    for (const skillId of [foreign.id, library.id]) expect(() => service.propose(bot.id, { kind: 'skill', skillId, name: 'overwrite', description: 'Fixture', body: 'No' })).toThrow(/own editable/)
    expect(() => service.decide({ botId: other.id, ids: [created.id], decision: 'reject' })).toThrow(/another bot/)
  })

  it('submits the tool suggestion once per action without applying it and validates bounds', async () => {
    const bot = store.bots.create({ name: 'Fixture' }), tool = knowledgeProposalTool(service)
    const conversation = store.conversations.create({ kind: 'dm', title: 'Fixture', botIds: [bot.id] })
    const context = { bot, conversation, turnId: 'fixture-turn', callId: 'fixture-call', actionId: 'fixture-action', signal: new AbortController().signal } as ToolContext
    const input = { change: { kind: 'memory-fact', text: 'Propose only' } }
    expect((await tool.execute(input, context)).isError).not.toBe(true)
    expect((await tool.recovery!.recover(input, context))?.isError).not.toBe(true)
    expect(service.list(bot.id)).toHaveLength(1)
    expect(memory.list(bot.id)).toHaveLength(0)
    expect((await tool.execute({ change: { kind: 'memory-fact', text: 'Different input' } }, context)).isError).toBe(true)
    expect(() => service.propose(bot.id, { kind: 'memory-fact', text: 'x'.repeat(4001) })).toThrow()
    expect(() => service.decide({ botId: bot.id, ids: [], decision: 'accept' })).toThrow()
  })

  it('keeps exact tool source references across reopen and carries an accepted fact’s source without applying early', async () => {
    const bot = store.bots.create({ name: 'Fixture' }), conversation = store.conversations.create({ kind: 'dm', title: 'Source', botIds: [bot.id] })
    const entry = store.entries.append({ conversationId: conversation.id, kind: 'message', author: { kind: 'user' }, text: 'Synthetic source', mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false })
    const tool = knowledgeProposalTool(service), context = { bot, conversation, userEntryId: entry.id, turnId: 'source-turn', callId: 'call', actionId: 'source-action', signal: new AbortController().signal } as ToolContext
    const input = { change: { kind: 'memory-fact', text: 'A reviewed preference.' } }
    expect((await tool.execute(input, context)).isError).not.toBe(true)
    const proposal = service.list(bot.id)[0]!
    expect(proposal.source).toEqual({ kind: 'tool', available: true })
    expect(memory.list(bot.id)).toHaveLength(0)
    store.close(); initialize()
    expect(service.source(bot.id, proposal.id)).toEqual({ conversationId: conversation.id, turnId: 'source-turn', entryId: entry.id })
    expect((await knowledgeProposalTool(service).recovery!.recover(input, context))?.isError).not.toBe(true)
    expect(service.list(bot.id)).toHaveLength(1)
    service.decide({ botId: bot.id, ids: [proposal.id], decision: 'accept' })
    expect(memory.list(bot.id)[0]?.source).toEqual({ conversationId: conversation.id, entryId: entry.id })
  })

  it('checks live source membership and message identity, and keeps deleted-source suggestions reviewable', () => {
    const bot = store.bots.create({ name: 'Fixture' }), other = store.bots.create({ name: 'Other' })
    const chat = store.conversations.create({ kind: 'group', title: 'Source', botIds: [bot.id, other.id] })
    const foreign = store.conversations.create({ kind: 'dm', title: 'Other', botIds: [other.id] })
    const message = store.entries.append({ conversationId: chat.id, kind: 'message', author: { kind: 'user' }, text: 'Source', mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false })
    const change = { kind: 'memory-fact' as const, text: 'Kept suggestion' }
    expect(() => service.propose(bot.id, change, 'wrong', { conversationId: foreign.id, turnId: 'turn' })).toThrow(/source/)
    expect(() => service.propose(other.id, change, 'cross-message', { conversationId: foreign.id, turnId: 'turn', entryId: message.id })).toThrow(/source/)
    const proposal = service.propose(bot.id, change, 'source', { conversationId: chat.id, turnId: 'turn', entryId: message.id })
    expect(() => service.source(other.id, proposal.id)).toThrow(/belong/)
    store.conversations.update(chat.id, { botIds: [other.id] })
    expect(service.list(bot.id)[0]?.source).toEqual({ kind: 'tool', available: false })
    expect(() => service.source(bot.id, proposal.id)).toThrow(/no longer available/)
    store.conversations.update(chat.id, { botIds: [bot.id, other.id] })
    store.db.prepare('delete from entries where id=?').run(message.id)
    expect(() => service.source(bot.id, proposal.id)).toThrow(/no longer available/)
    expect(service.decide({ botId: bot.id, ids: [proposal.id], decision: 'reject' })[0]?.status).toBe('rejected')
    expect(service.propose(bot.id, change).source).toEqual({ kind: 'manual' })
  })

  it('does not rebind an existing proposal to a different source on replay', () => {
    const bot = store.bots.create({ name: 'Fixture' }), chat = store.conversations.create({ kind: 'dm', title: 'Source', botIds: [bot.id] })
    const change = { kind: 'memory-profile' as const, content: 'Checked profile' }
    const source = { conversationId: chat.id, turnId: 'original-turn' }
    const proposal = service.propose(bot.id, change, 'stable-action', source)
    expect(() => service.propose(bot.id, change, 'stable-action', { ...source, turnId: 'different-turn' })).toThrow(/source does not match/)
    store.conversations.delete(chat.id)
    expect(service.propose(bot.id, change, 'stable-action', source).source).toEqual({ kind: 'tool', available: false })
    expect(service.list(bot.id)[0]?.id).toBe(proposal.id)
  })

  it('upgrades a schema31 database without inventing sources for existing rows', () => {
    const path = join(dir, 'legacy.db'), legacy = new DatabaseSync(path)
    try {
      // This constructs a synthetic old database, not the upgrade under test. One
      // transaction avoids a disk commit per DDL statement on busy Windows runners.
      transaction(legacy, () => {
        for (const migration of MIGRATIONS.slice(0, 31)) legacy.exec(migration)
        legacy.exec('pragma user_version=31')
        legacy.prepare('insert into bots(id,name,handle,avatar,model,created_at,updated_at) values (?,?,?,?,?,?,?)')
          .run('legacy-bot', 'Legacy fixture', 'legacy', '{}', '{}', 0, 0)
        legacy.prepare('insert into knowledge_proposals(id,bot_id,change,before_text,baseline,status,created_at,updated_at) values (?,?,?,?,?,?,?,?)')
          .run('legacy', 'legacy-bot', JSON.stringify({ kind: 'memory-fact', text: 'Old suggestion' }), '', 'baseline', 'pending', 0, 0)
      })
    } finally { legacy.close() }
    const reopened = openStore(path, { homeDir: dir })
    try {
      const migrated = createKnowledgeService({ store: reopened, memory: createMemoryService(reopened.db), skills })
      expect(migrated.list('legacy-bot')[0]?.source).toEqual({ kind: 'legacy' })
      expect(() => migrated.source('legacy-bot', 'legacy')).toThrow(/no longer available/)
    } finally { reopened.close() }
  }, 30_000) // Real file migration, backup and reopen have a bounded integration budget.
})
