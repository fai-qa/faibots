import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowStep } from '@shared/workflows'
import { validateWorkflow, WORKFLOW_TEXT_LIMIT } from '@shared/workflows'
import { createHarness, type Harness } from '../agent/testing/fakes'
import type { PlatformStore } from '../store'
import { createWorkflowService } from './service'
import { workflowRepository } from './repository'

const step = (id: string, botId: string): Extract<WorkflowStep, { kind: 'task' }> => ({ kind: 'task', id, name: id, prompt: 'Process the input.', botId })
const gate: WorkflowStep = { kind: 'review', id: 'approve', name: 'Owner decision' }
describe('workflow execution', () => {
  let h: Harness
  let store: PlatformStore
  let service: ReturnType<typeof createWorkflowService>
  beforeEach(() => {
    h = createHarness()
    store = h.services.store as PlatformStore
    service = createWorkflowService(store, h.runtime)
  })
  afterEach(async () => { await service.shutdown(); await h.runtime.shutdown(); h.cleanup() })

  it('reports a known later connection failure before any earlier model turn and can still skip that branch', async () => {
    const first = h.bot('First'), last = h.bot('Final')
    h.engine.script(first.handle, api => api.say('Draft'))
    const requiredTool = { connection: 'Inbox', name: 'read_summary',
      binding: { serverId: 'removed', toolKey: 'mcp__inbox__' + 'a'.repeat(32) } }
    const later = { ...step('report', last.id), requiredTool }
    const flow = service.save({ name: 'Review', steps: [step('draft', first.id), later] })
    const blocked = service.start(flow.id, flow.revision, 'sample')
    await service.idle()
    expect(service.run(blocked.id)).toMatchObject({ status: 'failed', receipts: [
      { status: 'skipped' }, { status: 'failed', detail: expect.stringMatching(/connection.*unavailable/) }
    ] })
    expect(h.engine.turns).toHaveLength(0)
    const branch = service.save({ name: 'Select', steps: [step('draft', first.id),
      { kind: 'condition', id: 'branch', name: 'Choose', contains: 'missing', otherwise: null }, later] })
    const skipped = service.start(branch.id, branch.revision, '')
    await service.idle()
    expect(service.run(skipped.id)).toMatchObject({ status: 'completed', receipts: [
      { status: 'done' }, { status: 'done' }, { status: 'skipped' }
    ] })
    expect(h.engine.turns.map(t => t.botId)).toEqual([first.id])
  })

  it('rejects a mandatory downstream step without a configured provider before paying for the first step', async () => {
    const first = h.bot('First'), last = h.bot('Final')
    const flow = service.save({ name: 'Review', steps: [step('draft', first.id), step('report', last.id)] })
    store.bots.update(last.id, { model: { ...last.model, providerId: 'missing' } })
    const run = service.start(flow.id, flow.revision, '')
    await service.idle()
    expect(service.run(run.id).receipts[1]?.detail).toMatch(/enabled model/)
    expect(h.engine.turns).toHaveLength(0)
  })

  it('preflights unavailable recipients before earlier steps and preserves review during a pause', async () => {
    const first = h.bot('First'), last = h.bot('Final')
    h.engine.script(first.handle, api => api.say('Draft'))
    h.engine.script(last.handle, api => api.say('Checked'))
    const flow = service.save({ name: 'Review', steps: [step('draft', first.id), gate, step('report', last.id)] })
    store.bots.update(last.id, { availability: 'paused' })
    expect(() => service.start(flow.id, flow.revision, '')).toThrow(/paused/)
    expect(h.engine.turns).toHaveLength(0)
    store.bots.update(last.id, { availability: 'active' })
    const run = service.start(flow.id, flow.revision, '')
    await service.idle()
    store.bots.update(last.id, { availability: 'archived' })
    expect(() => service.review(run.id, gate.id, true)).toThrow(/archived/)
    expect(service.run(run.id).status).toBe('waiting')
    store.bots.update(last.id, { availability: 'active' })
    service.review(run.id, gate.id, true)
    await service.idle()
    expect(h.engine.turns.map(t => t.botId)).toEqual([first.id, last.id])
  })

  it.each(['publish', null])('skips an archived task when an approval points to %s', async next => {
    const skipped = h.bot('Unused'), last = h.bot('Publisher')
    h.engine.script(last.handle, api => api.say('Published'))
    const flow = service.save({ name: 'Review', steps: [
      { ...gate, next }, step('unused', skipped.id), step('publish', last.id)
    ] })
    const run = service.start(flow.id, flow.revision, '')
    await service.idle()
    store.bots.update(skipped.id, { availability: 'archived' })
    service.review(run.id, gate.id, true)
    await service.idle()
    expect(service.run(run.id)).toMatchObject({ status: 'completed', receipts: [
      { status: 'done' }, { status: 'skipped' }, { status: next ? 'done' : 'skipped' }
    ] })
    expect(h.engine.turns.map(t => t.botId)).toEqual(next ? [last.id] : [])
  })

  it('checks a paused conditional task only on the path that actually runs it', async () => {
    const optional = h.bot('Optional')
    const flow = service.save({ name: 'Route', steps: [
      { kind: 'condition', id: 'route', name: 'Route', contains: 'urgent', otherwise: null },
      step('optional', optional.id)
    ] })
    store.bots.update(optional.id, { availability: 'paused' })
    const skipped = service.start(flow.id, flow.revision, 'routine')
    await service.idle()
    expect(service.run(skipped.id)).toMatchObject({ status: 'completed', receipts: [{ status: 'done' }, { status: 'skipped' }] })
    const blocked = service.start(flow.id, flow.revision, 'urgent')
    await service.idle()
    expect(service.run(blocked.id)).toMatchObject({ status: 'failed', receipts: [
      { status: 'done' }, { status: 'failed', detail: expect.stringMatching(/paused/) }
    ] })
    expect(h.engine.turns).toHaveLength(0)
  })

  it('runs real bot turns, pauses durably, forwards output, and keeps the original definition and receipts', async () => {
    const a = h.bot('Editor'), b = h.bot('Publisher')
    h.engine.script(a.handle, api => api.say('Checked draft'))
    h.engine.script(b.handle, api => api.say('Release outline'))
    const flow = service.save({ name: 'Release', steps: [step('write', a.id), gate, step('publish', b.id)] })
    const started = service.start(flow.id, flow.revision, 'Brief A')
    expect(() => service.start(flow.id, flow.revision, 'duplicate')).toThrow(/active/)
    await service.idle()
    const paused = service.run(started.id)
    expect(paused.status).toBe('waiting')
    expect(paused.receipts[0]).toMatchObject({ status: 'done', output: 'Checked draft' })
    expect(paused.receipts[1]?.status).toBe('waiting')
    expect(() => service.remove(flow.id, flow.revision)).toThrow(/active/)
    const changed = service.save({ ...flow, name: 'Next version', steps: [gate] })
    expect(changed.revision).toBe(2)
    await service.shutdown()
    service = createWorkflowService(store, h.runtime)
    expect(service.run(started.id).status).toBe('waiting')
    expect(() => service.review(started.id, 'stale', true)).toThrow(/no longer waiting/)
    service.review(started.id, gate.id, true)
    expect(() => service.review(started.id, gate.id, true)).toThrow(/no longer waiting/)
    await service.idle()
    const run = service.run(started.id)
    expect(run).toMatchObject({ status: 'completed', revision: 1, name: 'Release', output: 'Release outline' })
    expect(run.receipts.map(item => item.status)).toEqual(['done', 'done', 'done'])
    expect(h.engine.turns[1]?.newTexts.join(' ')).toContain('Checked draft')
    const conversation = run.receipts[2]!.conversationId!
    expect(store.entries.page(conversation, { limit: 10 }).entries[0]?.trigger).toMatchObject({ kind: 'workflow', runId: run.id, stepId: 'publish' })
    expect(service.recent(flow.id)).toHaveLength(1)
    expect(() => service.start(flow.id, flow.revision, '')).toThrow(/changed/)
    expect(() => service.save({ ...flow, name: 'Stale edit' })).toThrow(/changed/)
  })

  it('tests a single saved step with supplied input without executing adjacent tasks', async () => {
    const bot = h.bot('Desk')
    h.engine.script(bot.handle, api => api.say('Checked sample'))
    const flow = service.save({name:'Desk flow', steps:[
      step('prepare', bot.id), { ...step('check', bot.id), source:{stepId:'prepare'} }, gate
    ]})
    expect(() => service.start(flow.id, 0, 'sample', 'check')).toThrow(/changed/)
    expect(() => service.start(flow.id, 1, 'sample', 'missing')).toThrow(/no longer exists/)
    const started = service.start(flow.id, 1, 'sample of upstream output', 'check')
    expect(() => service.start(flow.id, 1, '', 'prepare')).toThrow(/active/)
    await service.idle()
    const result = service.run(started.id)
    expect(result).toMatchObject({status:'completed', testStepId:'check', output:'Checked sample'})
    expect(result.steps.map(item => item.id)).toEqual(['check'])
    expect(service.list()[0]?.steps).toEqual(flow.steps)
    expect(service.recent(flow.id)[0]?.testStepId).toBe('check')
    expect(h.engine.turns).toHaveLength(1)
    expect(h.engine.turns[0]?.newTexts.join(' ')).toContain('sample of upstream output')
  })

  it('tests conditional routing and approval independently, preserving pause and review gates', async () => {
    const bot = h.bot('Desk')
    const flow = service.save({name:'Triage', steps:[
      {id:'priority', name:'Priority', kind:'condition', contains:'urgent', otherwise:'dispatch'}, gate, step('dispatch',bot.id)
    ]})
    const run = service.start(flow.id, 1, 'standard', 'priority')
    await service.idle()
    expect(service.run(run.id)).toMatchObject({ status:'completed', receipts:[{detail:'Text did not match.'}] })
    const review = service.start(flow.id, 1, 'sample', gate.id)
    await service.idle()
    expect(service.run(review.id)).toMatchObject({status:'waiting', output:'sample'})
    service.review(review.id, gate.id, true)
    await service.idle()
    expect(service.run(review.id).status).toBe('completed')
    const paused = service.organize({id:flow.id, revision:1, action:'pause'})
    expect(() => service.start(flow.id, paused.revision, '', 'dispatch')).toThrow(/Resume/)
    expect(h.engine.turns).toHaveLength(0)
  })

  it('uses the drawn flow through bot, approval and both condition exits, retaining skipped receipts', async () => {
    const bot = h.bot('Routing')
    h.engine.script(bot.handle, api => api.say('Branch executed'))
    const flow = service.save({name:'Two paths', steps:[
      {kind:'condition',name:'Priority',id:'priority',contains:'urgent',next:'approve',otherwise:'normal'},
      {...step('normal',bot.id),next:'finish'},
      {...gate,next:'urgent'},
      {...step('unreachable',bot.id),next:null},
      {...step('urgent',bot.id),next:null},
      step('finish',bot.id)
    ]})
    const urgent = service.start(flow.id,1,'urgent')
    await service.idle()
    expect(service.run(urgent.id)).toMatchObject({status:'waiting',cursor:2})
    service.review(urgent.id,gate.id,true)
    await service.idle()
    expect(service.run(urgent.id).receipts.map(r => r.status)).toEqual(['done','skipped','done','skipped','done','skipped'])
    const regular = service.start(flow.id,1,'routine')
    await service.idle()
    expect(service.run(regular.id).receipts.map(r => r.status)).toEqual(['done','done','skipped','skipped','skipped','done'])
    expect(h.engine.turns).toHaveLength(3)
    const test = service.start(flow.id,1,'sample','normal')
    await service.idle()
    expect(service.run(test.id)).toMatchObject({status:'completed',testStepId:'normal',receipts:[{status:'done'}]})
  })

  it('routes around steps and fails closed if a selected source never ran', async () => {
    const bot = h.bot('Focus')
    const condition: WorkflowStep = { id: 'check', kind: 'condition', name: 'Filter', contains: 'urgent', otherwise: 'last' }
    const flow = service.save({ name: 'Filter', steps: [condition, step('draft', bot.id), { ...step('last', bot.id), source: { stepId: 'draft' } }] })
    const skipped = service.start(flow.id, 1, 'Ordinary')
    await service.idle()
    const result = service.run(skipped.id)
    expect(result.status).toBe('failed')
    expect(result.receipts.map(item => item.status)).toEqual(['done', 'skipped', 'failed'])
    expect(result.receipts[2]?.detail).toMatch(/did not produce/)
    expect(h.engine.turns).toHaveLength(0)
    h.engine.script(bot.handle, api => api.say('YES'))
    const matches = service.start(flow.id, 1, 'URGENT')
    await service.idle()
    expect(service.run(matches.id).status).toBe('completed')
    expect(h.engine.turns[1]?.newTexts.join(' ')).toContain('YES')
  })

  it('produces independent outputs from the original input and retains a bounded handoff', async () => {
    const bot = h.bot('Split')
    h.engine.script(bot.handle, api => api.say('x'.repeat(WORKFLOW_TEXT_LIMIT + 5)))
    const flow = service.save({ name: 'Two outputs', steps: [step('first', bot.id), { ...step('second', bot.id), source: 'input' }] })
    const started = service.start(flow.id, 1, 'shared input')
    await service.idle()
    const run = service.run(started.id)
    expect(run.status).toBe('completed')
    expect(run.receipts[0]?.clipped).toBe(true)
    expect(run.receipts[0]?.output).toHaveLength(WORKFLOW_TEXT_LIMIT)
    expect(h.engine.turns[1]?.newTexts.join(' ')).toContain('shared input')
    expect(h.engine.turns[1]?.newTexts.join(' ')).not.toContain('xxxxx')
  })

  it('declines a paused run without executing downstream steps and never replays interrupted turns', async () => {
    const bot = h.bot('Desk')
    const flow = service.save({ name: 'Review', steps: [gate, step('next', bot.id)] })
    const started = service.start(flow.id, 1, '')
    await service.idle()
    expect(service.review(started.id, gate.id, false).status).toBe('cancelled')
    const orphan = workflowRepository(store.db).start(flow, 'old input')
    await service.shutdown()
    service = createWorkflowService(store, h.runtime)
    expect(service.run(orphan.id)).toMatchObject({ status: 'interrupted', receipts: [{ status: 'interrupted' }, { status: 'skipped' }] })
    expect(h.engine.turns).toHaveLength(0)
  })

  it('announces durable starts, reviews, rejection and cancellation to the workflow and dashboard', async () => {
    await service.shutdown()
    const events: string[] = []
    const flow = service.save({name:'Approval',steps:[gate,{...gate,id:'second'}]})
    service = createWorkflowService(store,h.runtime,undefined,() => events.push(service.recent(flow.id)[0]!.status))
    const run = service.start(flow.id,flow.revision,'')
    await service.idle()
    service.review(run.id,gate.id,true)
    await service.idle()
    service.review(run.id,'second',false)
    const other = service.start(flow.id,flow.revision,'')
    await service.idle()
    service.cancel(other.id)
    expect(events).toEqual(['running','waiting','running','waiting','cancelled','running','waiting','cancelled'])
  })

  it('persists workflow folders, rejects stale moves and pauses new starts without stranding an active review', async () => {
    const saved = service.save({ name: 'Delivery review', steps: [gate] })
    const waiting = service.start(saved.id, saved.revision, 'Synthetic shipment')
    await service.idle()
    const moved = service.organize({ id: saved.id, revision: saved.revision, action: 'move', folder: '  Deliveries  ' })
    expect(moved.folder).toBe('Deliveries')
    expect(() => service.organize({ id: saved.id, revision: saved.revision, action: 'move', folder: 'Stale' })).toThrow(/changed/)
    const paused = service.organize({ id: saved.id, revision: moved.revision, action: 'pause' })
    expect(() => service.start(paused.id, paused.revision, '')).toThrow(/Resume/)
    service.review(waiting.id, gate.id, true)
    await service.idle()
    expect(service.run(waiting.id).status).toBe('completed')
    await service.shutdown()
    service = createWorkflowService(store, h.runtime)
    expect(service.list()).toMatchObject([{ folder: 'Deliveries', paused: true }])
    const resumed = service.organize({ id: saved.id, revision: paused.revision, action: 'resume' })
    expect(service.start(saved.id, resumed.revision, '').status).toBe('running')
    await service.idle()
    const root = service.organize({ id: saved.id, revision: resumed.revision, action: 'move', folder: '' })
    expect(root.folder).toBeUndefined()
  })

  it('stops after a failed bot turn and does not pass partial text to the next bot', async () => {
    const bot = h.bot('Blocked', { dailyRunLimit: 1 })
    h.engine.script(bot.handle, api => api.say('done'))
    const flow = service.save({ name: 'Bounded', steps: [step('one', bot.id), step('two', bot.id), step('three', bot.id)] })
    const started = service.start(flow.id, 1, '')
    await service.idle()
    const result = service.run(started.id)
    expect(result.status).toBe('failed')
    expect(result.receipts.map(item => item.status)).toEqual(['done','failed','skipped'])
    expect(result.receipts[1]?.detail).toBeTruthy()
    expect(h.engine.turns).toHaveLength(1)
  })

  it('acknowledges cancellation only after the running operation settles', async () => {
    const bot = h.bot('Cancel')
    await service.shutdown()
    let settle!: () => void
    let entered!: () => void
    const running = new Promise<void>(resolve => { entered = resolve })
    const fixture = vi.fn(async () => {
      entered()
      await new Promise<void>(resolve => { settle = resolve })
      return { status: 'done' as const, reply: 'late', conversationId: 'room', entryId: 'entry' }
    })
    service = createWorkflowService(store, { runAutomated: fixture })
    const flow = service.save({ name: 'Stop', steps: [step('one', bot.id), step('two', bot.id)] })
    const started = service.start(flow.id, 1, '')
    await running
    expect(service.cancel(started.id).status).toBe('cancelling')
    expect(() => service.start(flow.id, 1, '')).toThrow(/active/)
    settle(); await service.idle()
    expect(service.run(started.id)).toMatchObject({ status: 'cancelled', receipts: [{ status: 'cancelled' }, { status: 'skipped' }] })
    expect(fixture).toHaveBeenCalledTimes(1)
  })

  it('rejects unknown bot assignments, duplicate IDs and cyclic or missing branches', () => {
    expect(() => service.save({ name: 'No bot', steps: [step('gone', 'absent')] })).toThrow(/available bot/)
    expect(() => validateWorkflow({ name: 'Duplicate', steps: [gate, gate] })).toThrow(/unique/)
    for (const otherwise of ['loop', 'missing']) {
      expect(() => validateWorkflow({ name: 'Loop', steps: [{ id: 'loop', kind: 'condition', name: 'Loop', contains: 'x', otherwise }] })).toThrow(/later step/)
    }
  })
})
