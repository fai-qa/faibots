import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { MAX_SKILL_CHARS, type MemoryFact } from '@shared/domain'
import type { KnowledgeChange, KnowledgeProposal, KnowledgeReviewInvoke, KnowledgeSourceAddress } from '@shared/knowledge-review'
import type { MemoryService, SkillService } from '../contracts'
import type { PlatformStore } from '../store'
import { bool, num, optStr, parseJson, str, transaction, type Row } from '../store/db'
import { MAX_SKILL_DESCRIPTION, MAX_SKILL_NAME, SKILL_NAME_PATTERN } from '../skills/naming'

const id = z.string().min(1).max(256)
const sourceSchema = z.object({ conversationId: id, turnId: id, entryId: id.optional() }).strict()
export const knowledgeChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('memory-fact'), factId: id.optional(), text: z.string().trim().min(1).max(4000) }).strict(),
  z.object({ kind: z.literal('memory-profile'), content: z.string().max(20_000) }).strict(),
  z.object({ kind: z.literal('skill'), skillId: id.optional(), name: z.string().max(MAX_SKILL_NAME).regex(SKILL_NAME_PATTERN),
    description: z.string().trim().min(1).max(MAX_SKILL_DESCRIPTION), body: z.string().min(1).max(MAX_SKILL_CHARS) }).strict()
])
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function proposal(row: Row): KnowledgeProposal {
  return { id: str(row.id), botId: str(row.bot_id), change: JSON.parse(str(row.change)) as KnowledgeChange,
    before: str(row.before_text), status: str(row.status) as KnowledgeProposal['status'], error: optStr(row.error),
    createdAt: num(row.created_at), updatedAt: num(row.updated_at) }
}

export function createKnowledgeService({ store, memory, skills }: { store: PlatformStore; memory: MemoryService; skills: SkillService }) {
  const db = store.db
  const get = (proposalId: string) => db.prepare('select * from knowledge_proposals where id=?').get(proposalId)
  const sourceAddress = (botId: string, value: unknown): KnowledgeSourceAddress | undefined => {
    const parsed = sourceSchema.safeParse(value)
    if (!parsed.success) return undefined
    const source = parsed.data, conversation = store.conversations.get(source.conversationId)
    if (!conversation || !conversation.botIds.includes(botId)) return undefined
    if (source.entryId) {
      const entry = store.entries.get(source.entryId)
      if (!entry || entry.conversationId !== conversation.id) return undefined
    }
    return source
  }
  const readOrigin = (row: Row): unknown => parseJson(row.source, null)
  const present = (row: Row): KnowledgeProposal => {
    const origin = readOrigin(row)
    return { ...proposal(row), source: origin && typeof origin === 'object' && 'kind' in origin && origin.kind === 'manual'
      ? { kind: 'manual' } : origin ? { kind: 'tool', available: !!sourceAddress(str(row.bot_id), origin) } : { kind: 'legacy' } }
  }
  const baseline = (botId: string, change: KnowledgeChange): { signature: string; before: string } => {
    if (!store.bots.get(botId)) throw new Error('Bot no longer exists.')
    if (change.kind === 'memory-profile') {
      const profile = memory.getProfile(botId)
      return { signature: digest(profile), before: profile.content }
    }
    if (change.kind === 'memory-fact') {
      if (!change.factId) return { signature: digest(null), before: '' }
      const row = db.prepare('select * from memory_facts where id=? and bot_id=?').get(change.factId, botId)
      if (!row) throw new Error('The memory fact no longer exists or belongs to another bot.')
      // Preserve the existing baseline shape while resolving one exact scoped record,
      // independent of list pagination or the number of remembered facts.
      const source = parseJson<MemoryFact['source'] | null>(row.source, null)
      const fact: MemoryFact = { id: str(row.id), botId: str(row.bot_id), tier: 'log', text: str(row.text), pinned: bool(row.pinned),
        ...(source && { source }), createdBy: str(row.created_by) === 'user' ? 'user' : 'bot', createdAt: num(row.created_at), updatedAt: num(row.updated_at) }
      return { signature: digest(fact), before: fact.text }
    }
    skills.rescan()
    if (!change.body.trim()) throw new Error('Skill instructions cannot be empty.')
    if (!change.skillId) {
      if (skills.list(botId).some(s => s.ownerBotId === botId && s.name === change.name)) throw new Error('A skill with this name now exists. Propose an update to that skill instead.')
      return { signature: digest(null), before: '' }
    }
    const skill = skills.get(change.skillId)
    if (skill.ownerBotId !== botId || skill.readOnly) throw new Error('Only this bot’s own editable skills can be proposed for update.')
    return { signature: digest({ name: skill.name, description: skill.description, body: skill.body, updatedAt: skill.updatedAt }),
      before: `${skill.name}\n${skill.description}\n\n${skill.body}` }
  }
  const service = {
    list(botId: string): KnowledgeProposal[] {
      id.parse(botId)
      return db.prepare('select * from knowledge_proposals where bot_id=? order by created_at desc,id desc').all(botId).map(present)
    },
    source(botId: string, proposalId: string): KnowledgeSourceAddress {
      id.parse(botId); id.parse(proposalId)
      const row = get(proposalId)
      if (!row || row.bot_id !== botId) throw new Error('This suggestion does not belong to this bot or no longer exists.')
      const source = sourceAddress(botId, readOrigin(row))
      if (!source) throw new Error('The source conversation or message is no longer available to this bot.')
      return source
    },
    propose(botId: string, input: KnowledgeChange, requestId?: string, source?: KnowledgeSourceAddress): KnowledgeProposal {
      id.parse(botId); const change = knowledgeChangeSchema.parse(input)
      const origin = source === undefined ? { kind: 'manual' } : sourceSchema.parse(source)
      if (requestId) {
        z.string().min(1).max(1024).parse(requestId)
        const previous = db.prepare('select * from knowledge_proposals where request_id=?').get(requestId)
        if (previous) {
          if (previous.bot_id !== botId || previous.change !== JSON.stringify(change)) throw new Error('Proposal identity does not match the original suggestion.')
          if (previous.source && previous.source !== JSON.stringify(origin)) throw new Error('Proposal source does not match the original suggestion.')
          return present(previous)
        }
      }
      if (source && !sourceAddress(botId, origin)) throw new Error('The suggestion source does not belong to this bot or is no longer available.')
      if (Number(db.prepare("select count(*) n from knowledge_proposals where bot_id=? and status in ('pending','failed')").get(botId)!.n) >= 250) throw new Error('Review existing suggestions before adding more (250 pending limit).')
      const current = baseline(botId, change), proposalId = randomUUID(), now = Date.now()
      db.prepare('insert into knowledge_proposals(id,bot_id,change,before_text,baseline,status,error,request_id,created_at,updated_at,source) values (?,?,?,?,?,?,null,?,?,?,?)')
        .run(proposalId, botId, JSON.stringify(change), current.before, current.signature, 'pending', requestId ?? null, now, now, JSON.stringify(origin))
      return present(get(proposalId)!)
    },
    decide(req: KnowledgeReviewInvoke['knowledge:decide']['req']): KnowledgeProposal[] {
      const input = z.object({ botId: id, ids: z.array(id).min(1).max(100), decision: z.enum(['accept', 'reject']) }).strict().parse(req)
      const ids = [...new Set(input.ids)]
      for (const proposalId of ids) {
        const row = get(proposalId)
        if (!row || row.bot_id !== input.botId) throw new Error('A selected suggestion no longer exists or belongs to another bot.')
      }
      return ids.map(proposalId => {
        const row = get(proposalId)!, current = present(row)
        if (current.status === 'accepted' || current.status === 'rejected') return current
        if (input.decision === 'reject') {
          db.prepare("update knowledge_proposals set status='rejected',error=null,updated_at=? where id=?").run(Date.now(), proposalId)
          return present(get(proposalId)!)
        }
        try {
          transaction(db, () => {
            const change = knowledgeChangeSchema.parse(current.change)
            if (baseline(input.botId, change).signature !== row.baseline) throw new Error('The current content changed since this suggestion. Review it and request a new suggestion; this draft is kept.')
            if (change.kind === 'memory-profile') memory.setProfile(input.botId, change.content)
            else if (change.kind === 'memory-fact') {
              if (change.factId) memory.update(change.factId, { text: change.text })
              else {
                const source = sourceAddress(input.botId, readOrigin(row))
                memory.add({ botId: input.botId, text: change.text, createdBy: 'user',
                  ...(source && { source: { conversationId: source.conversationId, ...(source.entryId && { entryId: source.entryId }) } }) })
              }
            } else skills.save({ id: change.skillId, ownerBotId: input.botId, name: change.name, description: change.description, body: change.body })
            db.prepare("update knowledge_proposals set status='accepted',error=null,updated_at=? where id=?").run(Date.now(), proposalId)
          })
        } catch (error) {
          const message = (error instanceof Error ? error.message : String(error)).slice(0, 800)
          db.prepare("update knowledge_proposals set status='failed',error=?,updated_at=? where id=?").run(`${message} You can retry a temporary failure or reject this suggestion.`, Date.now(), proposalId)
        }
        return present(get(proposalId)!)
      })
    }
  }
  return service
}
export type KnowledgeService = ReturnType<typeof createKnowledgeService>
