import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore, type PlatformStore } from '../store'
import { listActivity } from './activity'

describe('persisted Activity', () => {
  let dir: string, store: PlatformStore
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'faibots-activity-')); store = openStore(join(dir, 'fixture.db'), { homeDir: dir }) })
  afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  function fixture() {
    const chief = store.bots.create({ name: 'fai', isPrimary: true }), worker = store.bots.create({ name: 'Fixture worker' })
    const chat = store.conversations.create({ kind: 'dm', title: 'Fixture work', botIds: [chief.id] })
    const entry = store.entries.append({ conversationId: chat.id, kind: 'message', author: { kind: 'user' }, text: 'Synthetic request', mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false })
    const question = store.entries.append({ conversationId: chat.id, kind: 'message', author: { kind: 'bot', botId: chief.id }, text: 'Check fixture', mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false })
    store.db.prepare(`insert into chief_work(id,conversation_id,user_entry_id,objective,deliverable,checks,state,revision,updated_at)
      values ('work-fixture',?,?, 'Fixture report','Report','Synthetic check','cancelled',1,1000)`).run(chat.id, entry.id)
    store.turns.record({ id: 'turn-fixture', botId: worker.id, conversationId: chat.id, conversationKind: 'dm', trigger: 'user', status: 'cancelled', providerId: '', modelId: 'fixture', inputTokens: 0, outputTokens: 0, startedAt: 900, endedAt: 1000 })
    store.db.prepare(`insert into delegations(id,caller_id,child_id,input_hash,parent_entry_id,question_id,state,created_at,updated_at)
      values ('assignment-fixture',?,?,'fixture',?,?,'reconciliation_required',900,1000)`).run(chief.id, worker.id, entry.id, question.id)
    const action = store.actions.claim({ id: 'action-fixture', botId: worker.id, conversationId: chat.id, toolName: 'fixture_tool', inputDigest: 'private-digest', capability: 'fixture' }, false)
    if (action.kind !== 'claimed') throw new Error('Fixture claim failed')
    store.actions.dispatch(action.record.id, action.record.attempt!)
    store.actions.recoverInterrupted()
    store.db.prepare('update actions set updated_at=1000').run()
    const routine = store.routines.insert({ botId: worker.id, name: 'Fixture routine', prompt: 'Fixture', schedule: { kind: 'manual' }, enabled: false, webhookEnabled: false, createdBy: 'user', acceptance: null })
    store.routines.startRun({ botId: worker.id, routineId: routine.id, trigger: 'manual', status: 'cancelled', startedAt: 900, endedAt: 1000, conversationId: chat.id })
    return { chief, worker, chat }
  }

  it('marks partial results and shows the new question in place of a superseded draft', () => {
    fixture()
    const summary = () => listActivity(store.db, { kind: 'work' }).records[0]?.summary
    store.db.prepare("update chief_work set state='review', result='First attempt', partial=1").run()
    expect(summary()).toBe('Partial result · First attempt')
    store.db.prepare("update chief_work set state='needs_input', question='Which gate?'").run()
    expect(summary()).toBe('Which gate?')
    store.db.prepare("update chief_work set state='active'").run()
    expect(summary()).not.toContain('First attempt')
  })

  it('reads every existing record kind in a stable order without mutating or exposing action inputs', () => {
    fixture()
    const changes = store.db.prepare('select total_changes() n').get()!.n
    const result = listActivity(store.db, {})
    expect(new Set(result.records.map(row => row.kind))).toEqual(new Set(['work', 'turn', 'action', 'assignment', 'routine']))
    expect(result.records.map(row => row.key)).toEqual(result.records.map(row => row.key).sort().reverse())
    expect(result.records.filter(row => row.status === 'cancelled')).toHaveLength(3)
    expect(result.records.filter(row => row.status === 'attention')).toHaveLength(2)
    expect(JSON.stringify(result)).not.toContain('private-digest')
    expect(store.db.prepare('select total_changes() n').get()!.n).toBe(changes)
  })

  it('pages equal timestamps without omissions and filters by bot, kind, status and text', () => {
    const { chief, worker } = fixture()
    const all = listActivity(store.db, {}).records
    const first = listActivity(store.db, { limit: 2 })
    const second = listActivity(store.db, { limit: 2, before: first.before })
    const third = listActivity(store.db, { limit: 2, before: second.before })
    expect([...first.records, ...second.records, ...third.records]).toEqual(all)
    expect(third.before).toBeUndefined()
    expect(listActivity(store.db, { botId: chief.id }).records.map(r => r.kind).sort()).toEqual(['assignment', 'work'])
    expect(listActivity(store.db, { botId: worker.id }).records).toHaveLength(4)
    expect(listActivity(store.db, { kind: 'action', status: 'attention', search: 'FIXTURE_TOOL' }).records).toHaveLength(1)
    expect(listActivity(store.db, { kind: 'action', status: 'completed' }).records).toEqual([])
    for (const bad of [{ limit: 0 }, { limit: 101 }, { status: 'invented' }, { search: 'x'.repeat(201) }, { before: { at: -1, key: 'x' } }]) {
      expect(() => listActivity(store.db, bad as never)).toThrow()
    }
  })

  it('preserves cancellation and unknown outcomes after closing and reopening the database', () => {
    fixture()
    const before = listActivity(store.db, {})
    store.close()
    store = openStore(join(dir, 'fixture.db'), { homeDir: dir })
    expect(listActivity(store.db, {})).toEqual(before)
    expect(listActivity(store.db, { kind: 'action' }).records[0]?.state).toBe('unknown')
    expect(listActivity(store.db, { kind: 'routine' }).records[0]?.state).toBe('cancelled')
  })
})
