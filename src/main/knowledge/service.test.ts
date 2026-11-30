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
    const context = { bot, turnId: 'fixture-turn', callId: 'fixture-call', actionId: 'fixture-action', signal: new AbortController().signal } as ToolContext
    const input = { change: { kind: 'memory-fact', text: 'Propose only' } }
    expect((await tool.execute(input, context)).isError).not.toBe(true)
    expect((await tool.recovery!.recover(input, context))?.isError).not.toBe(true)
    expect(service.list(bot.id)).toHaveLength(1)
    expect(memory.list(bot.id)).toHaveLength(0)
    expect((await tool.execute({ change: { kind: 'memory-fact', text: 'Different input' } }, context)).isError).toBe(true)
    expect(() => service.propose(bot.id, { kind: 'memory-fact', text: 'x'.repeat(4001) })).toThrow()
    expect(() => service.decide({ botId: bot.id, ids: [], decision: 'accept' })).toThrow()
  })
})
