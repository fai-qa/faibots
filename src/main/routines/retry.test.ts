import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot, RoutineRun } from '@shared/domain'
import type { AutomatedRunResult, Runtime } from '../contracts'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { createHarness } from '../agent/testing/fakes'
import { textResult } from '../tools/define'
import { createRoutineService } from './routines'

describe('explicit routine retry', () => {
  let store: PlatformStore
  let bot: Bot
  let service: ReturnType<typeof createRoutineService>
  let calls: Array<Parameters<Runtime['runAutomated']>[0]>
  let complete: (result: Partial<AutomatedRunResult>) => void
  const make = () => createRoutineService({ store, bus: fakeBus(), setTimer: () => 1, clearTimer() {}, runtime: {
    runAutomated: input => {
      calls.push(input)
      return new Promise(resolve => {
        complete = result => resolve({ status: 'error', conversationId: 'fixture-chat', entryId: 'fixture-entry', turnId: 'fixture-turn', reply: '', ...result })
        input.signal?.addEventListener('abort', () => complete({ status: 'cancelled' }), { once: true })
      })
    }
  } })
  beforeEach(() => {
    store = openStore(':memory:', { homeDir: join(tmpdir(), 'faibots-retry-test') })
    bot = store.bots.create({ name: 'Worker' })
    calls = []
    service = make()
  })
  afterEach(async () => { await service.shutdown(); store.close() })
  const routine = () => service.save({ botId: bot.id, name: 'Task', prompt: 'Recorded task', schedule: { kind: 'interval', everyMinutes: 60 } })
  const failed = async () => {
    const r = routine(); const run = service.runNow(r.id)
    complete({ status: 'error', error: 'Fictional model failure' }); await service.idle()
    return { r, run: store.routines.getRun(run.id)! }
  }

  it('captures a new immutable attempt, keeps the original task and leaves scheduling unchanged', async () => {
    const { r, run } = await failed()
    service.save({ ...r, prompt: 'Edited task for future scheduled runs' })
    const before = store.routines.get(r.id)!
    expect(() => service.retry(run.id, false)).toThrow(/confirm/)
    const retry = service.retry(run.id, true)
    expect(retry).toMatchObject({ retryOfRunId: run.id, taskPrompt: 'Recorded task', status: 'running', trigger: 'manual' })
    expect(retry.id).not.toBe(run.id)
    expect(calls[1]!.text).toBe('Recorded task')
    expect(store.routines.get(r.id)).toMatchObject({ prompt: before.prompt, schedule: before.schedule, nextRunAt: before.nextRunAt, enabled: before.enabled })
    expect(store.routines.getRun(run.id)).toEqual(run)
    expect(() => store.db.prepare('update routine_runs set retry_of_run_id = ? where id = ?').run('tampered', retry.id)).toThrow(/immutable/)
    expect(() => store.db.prepare('update routine_runs set task_prompt = ? where id = ?').run('tampered', retry.id)).toThrow(/immutable/)
    complete({ status: 'done' }); await service.idle()
    expect(store.routines.getRun(retry.id)?.retryOfRunId).toBe(run.id)
  })

  it.each(['paused', 'archived'] as const)('blocks a new retry when %s and preserves an existing receipt', async availability => {
    const { r, run } = await failed()
    const before = store.routines.get(r.id)
    store.bots.update(bot.id, { availability })
    expect(() => service.retry(run.id, true)).toThrow(availability)
    expect(store.routines.retryFor(run.id)).toBeUndefined()
    expect(store.routines.getRun(run.id)).toEqual(run)
    expect(store.routines.get(r.id)).toEqual(before)
    expect(calls).toHaveLength(1)
    store.bots.update(bot.id, { availability: 'active' })
    const child = service.retry(run.id, true)
    complete({ status: 'done' })
    await service.idle()
    store.bots.update(bot.id, { availability })
    expect(service.retry(run.id, true)).toMatchObject({ id: child.id, status: 'done' })
    expect(calls).toHaveLength(2)
  })

  it('returns one retry for duplicate requests, including after completion and service restart', async () => {
    const { run } = await failed()
    const child = service.retry(run.id, true)
    expect(service.retry(run.id, true).id).toBe(child.id)
    expect(calls).toHaveLength(2)
    complete({ status: 'error' }); await service.idle()
    const restarted = make()
    expect(restarted.retry(run.id, true).id).toBe(child.id)
    expect(calls).toHaveLength(2)
    const next = restarted.retry(child.id, true)
    expect(next.retryOfRunId).toBe(child.id)
    expect(calls).toHaveLength(3)
    complete({ status: 'done' }); await restarted.idle(); await restarted.shutdown()
    expect(service.runs({ routineId: run.routineId }).find(item => item.id === run.id)?.retryRunId).toBe(child.id)
  })

  it('refuses overlap, missing runs, unrecorded history, successful runs and interrupted receipts', async () => {
    const { r, run } = await failed()
    service.runNow(r.id)
    expect(() => service.retry(run.id, true)).toThrow(/already running/)
    complete({ status: 'done' }); await service.idle()
    expect(() => service.retry('missing', true)).toThrow(/not found/)
    for (const patch of [
      { status: 'error' as const, taskPrompt: undefined, turnId: undefined },
      { status: 'done' as const, taskPrompt: 'Task', turnId: 'known' },
      { status: 'cancelled' as const, taskPrompt: 'Task', turnId: undefined }
    ]) {
      const old = store.routines.startRun({ routineId: r.id, botId: bot.id, trigger: 'manual', startedAt: 1, endedAt: 2, ...patch })
      expect(() => service.retry(old.id, true)).toThrow()
    }
    expect(calls).toHaveLength(2)
  })

  it('allows a skipped task as a fresh attempt subject to the runtime limit', async () => {
    const r = routine()
    const old = store.routines.startRun({ routineId: r.id, botId: bot.id, trigger: 'schedule', status: 'skipped', startedAt: 1, endedAt: 2, taskPrompt: 'Skipped task' })
    service.retry(old.id, true)
    expect(calls[0]!.text).toBe('Skipped task')
    complete({ status: 'limited', error: 'Daily limit reached' }); await service.idle()
    expect(service.runs({ routineId: r.id })[0]).toMatchObject({ status: 'skipped', retryOfRunId: old.id })
  })

  it.each(['claimed', 'dispatched', 'unknown'] as const)('refuses retry while a bot action is %s', async state => {
    const { run } = await failed()
    const claim = store.actions.claim({ id: 'fictional-action', botId: bot.id, conversationId: 'fixture-chat', toolName: 'effect', inputDigest: 'digest', capability: 'test' }, false)
    if (claim.kind !== 'claimed') throw new Error('fixture claim failed')
    if (state !== 'claimed') store.actions.dispatch('fictional-action', claim.record.attempt!)
    if (state === 'unknown') store.actions.finish('fictional-action', claim.record.attempt!, 'unknown')
    expect(() => service.retry(run.id, true)).toThrow(/unresolved outcome/)
    expect(service.runs({ routineId: run.routineId })[0]?.retryBlockedReason).toMatch(/unresolved outcome/)
    expect(calls).toHaveLength(1)
  })

  it('does not mistake a host-owned HTML snapshot card for an unreceipted external effect', async () => {
    const { run } = await failed()
    const chat = store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    store.entries.append({ conversationId: chat.id, kind: 'tool-call', author: { kind: 'bot', botId: bot.id }, text: '', mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false,
      meta: { turnId: run.turnId }, toolCall: { callId: 'snapshot', toolName: 'html_preview', title: 'HTML output', input: {}, status: 'done',
        htmlPreview: { name: 'index.html', sourcePath: 'index.html', html: '<p>Output</p>', sourceSha256: 'source', sha256: 'snapshot', capturedAt: 1, redacted: false } } })
    const retry = service.retry(run.id, true)
    expect(retry.retryOfRunId).toBe(run.id)
    complete({ status: 'done' }); await service.idle()
    expect(calls).toHaveLength(2)
  })

  it.each(['shell', 'html_preview'])('refuses uncertain engine-owned %s tools without an action receipt', async toolName => {
    const { run } = await failed()
    const chat = store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    store.entries.append({ conversationId: chat.id, kind: 'tool-call', author: { kind: 'bot', botId: bot.id }, text: '', mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false,
      meta: { turnId: run.turnId }, toolCall: { callId: 'tool', toolName, title: 'Command', input: {}, status: 'done' } })
    expect(() => service.retry(run.id, true)).toThrow(/without action receipts/)
    expect(calls).toHaveLength(1)
  })
})

it('retry reads current tool permission instead of replaying the old decision', async () => {
  const h = createHarness()
  const service = createRoutineService({ store: h.services.store, bus: h.services.bus, runtime: h.runtime })
  try {
    const bot = h.bot('Worker')
    let effects = 0
    h.services.tools.register({ name: 'fictional_effect', source: 'builtin', description: '', inputSchema: {}, defaultPermission: 'always', activityLabel: 'Fictional effect', execute: async () => { effects++; return textResult('completed') } })
    h.engine.script(bot.handle, async api => { await api.tool('fictional_effect', {}); throw new Error('Failure after known completed effect') })
    const r = service.save({ botId: bot.id, name: 'Task', prompt: 'Task', schedule: { kind: 'manual' } })
    const original = service.runNow(r.id); await service.idle()
    expect(effects).toBe(1)
    expect(storeRun(service, original.id).status).toBe('error')
    h.services.store.bots.update(bot.id, { toolPermissions: { fictional_effect: 'never' } })
    h.engine.script(bot.handle, async api => { const result = await api.tool('fictional_effect', {}); expect(result.isError).toBe(true); api.say('Permission is now denied') })
    service.retry(original.id, true); await service.idle()
    expect(effects).toBe(1)
    expect(h.engine.turns).toHaveLength(2)
  } finally { await service.shutdown(); await h.runtime.shutdown(); h.cleanup() }
})

it('retry never repeats an external effect with a lost reply', async () => {
  const h = createHarness()
  const service = createRoutineService({ store: h.services.store, bus: h.services.bus, runtime: h.runtime })
  try {
    const bot = h.bot('Worker'); let effects = 0
    h.services.tools.register({ name: 'uncertain_effect', source: 'builtin', description: '', inputSchema: {}, defaultPermission: 'always', activityLabel: 'Uncertain effect', execute: async () => { effects++; throw new Error('Lost reply') } })
    h.engine.script(bot.handle, async api => { await api.tool('uncertain_effect', {}) })
    const r = service.save({ botId: bot.id, name: 'Task', prompt: 'Task', schedule: { kind: 'manual' } })
    const original = service.runNow(r.id); await service.idle()
    expect(() => service.retry(original.id, true)).toThrow(/unresolved outcome/)
    expect(effects).toBe(1)
    expect(h.engine.turns).toHaveLength(1)
  } finally { await service.shutdown(); await h.runtime.shutdown(); h.cleanup() }
})

function storeRun(service: ReturnType<typeof createRoutineService>, id: string): RoutineRun { return service.runs({}).find(run => run.id === id)! }
