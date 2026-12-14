import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '@shared/domain'
import { EVERY_MONTH } from '@shared/routines'
import type { AutomatedRunResult, Runtime } from '../contracts'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import * as acceptance from './acceptance'
import { routineTools, toSchedule } from './routine-tools'
import { CATCH_UP_WINDOW_MS, createRoutineService, WEBHOOK_RUNS_PER_HOUR, WebhookError } from './routines'

const MIN = 60_000
const at = (h: number, m = 0) => new Date(2026, 9, 19, h, m).getTime() // Monday 19 Oct 2026

/** A runtime whose runs finish when the test says so. */
function fakeRuntime() {
  const calls: { botId: string; text: string; via: string; signal?: AbortSignal; finish(r?: Partial<AutomatedRunResult>): void }[] = []
  return {
    calls,
    runAutomated(input: Parameters<Runtime['runAutomated']>[0]): Promise<AutomatedRunResult> {
      return new Promise<AutomatedRunResult>((resolve) => {
        const finish = (r: Partial<AutomatedRunResult> = {}) =>
          resolve({ status: 'done', conversationId: 'dm1', entryId: 'e1', reply: 'Done it.', ...r })
        input.signal?.addEventListener('abort', () => finish({ status: 'cancelled', reply: '' }), { once: true })
        const via = input.trigger.kind === 'routine' ? input.trigger.via : 'mission'
        calls.push({ botId: input.botId, text: input.text, via, ...(input.signal && { signal: input.signal }), finish })
      })
    }
  }
}

describe('routine service', () => {
  let store: PlatformStore
  let bot: Bot
  let clock: number
  let runtime: ReturnType<typeof fakeRuntime>
  let bus: ReturnType<typeof fakeBus>
  let service: ReturnType<typeof createRoutineService>

  let wake: (() => void) | undefined
  const make = () =>
    createRoutineService({ store, runtime, bus, now: () => clock,
      setTimer: fn => { wake = fn; return 1 }, clearTimer: () => { wake = undefined } })

  beforeEach(() => {
    store = openStore(':memory:', { homeDir: join(tmpdir(), 'faibots-test') })
    bot = store.bots.create({ name: 'Stark' })
    clock = at(7, 0)
    runtime = fakeRuntime()
    bus = fakeBus()
    service = make()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await service.shutdown()
    store.close()
  })

  it('validates and plans the next run', () => {
    const r = service.save({ botId: bot.id, name: ' Morning brief ', prompt: 'Brief me', schedule: { kind: 'daily', time: '8:00', days: [1, 2, 3, 4, 5] } })
    expect(r).toMatchObject({ name: 'Morning brief', enabled: true, nextRunAt: at(8, 0), createdBy: 'user', hasWebhookToken: false })
    expect(() => service.save({ botId: bot.id, name: 'x', prompt: '', schedule: { kind: 'manual' } })).toThrow('should do')
    expect(() => service.save({ botId: bot.id, name: 'x', prompt: 'y', schedule: { kind: 'interval', everyMinutes: 2 } })).toThrow('every 5 minutes')
    const off = service.save({ ...r, enabled: false })
    expect(off.nextRunAt).toBeUndefined()
    expect(bus.of('routines:changed').length).toBeGreaterThan(0)
  })

  it('blocks backdating active or paused one-time tasks and preserves completed history', () => {
    const draft = { botId: bot.id, name: 'Day close', prompt: 'Review the day', schedule: { kind: 'once' as const, at: clock } }
    expect(() => service.save(draft)).toThrow('future')
    expect(() => service.save({ ...draft, enabled: false })).toThrow('future')
    const saved = service.save({ ...draft, enabled: false, schedule: { kind: 'once', at: clock + MIN } })
    expect(() => service.save({ ...saved, schedule: draft.schedule })).toThrow('future')
    clock += 2 * MIN
    expect(service.save({ ...saved, name: 'Archived review' }).name).toBe('Archived review')
    expect(() => service.save({ ...saved, enabled: true })).toThrow('future')
  })

  it('claims one timed run with its receipt and never replays it after restart or clock rollback', async () => {
    const planned = clock + MIN
    const r = service.save({botId:bot.id,name:'Dispatch review',prompt:'Check deliveries.',schedule:{kind:'once',at:planned}})
    service.start()
    clock = planned
    service.tick(); service.tick()
    expect(runtime.calls).toHaveLength(1)
    expect(store.routines.get(r.id)?.nextRunAt).toBeUndefined()
    const receipt = service.runs({routineId:r.id})[0]!
    expect(receipt.status).toBe('running')
    expect(store.routines.claimOnce(planned,{routineId:r.id,botId:bot.id,trigger:'schedule',startedAt:clock,status:'running'})).toBeUndefined()
    runtime.calls[0]!.finish(); await service.idle()
    await service.shutdown(); clock -= MIN*2; service = make(); service.start(); clock=planned; service.tick()
    expect(service.runs({routineId:r.id})).toHaveLength(1)
    expect(runtime.calls).toHaveLength(1)
    expect(()=>service.save({...r,id:undefined})).toThrow('future')
  })

  it('records a skipped one-time receipt when paused or reopening too late', () => {
    const r = service.save({botId:bot.id,name:'Dispatch review',prompt:'Check deliveries.',schedule:{kind:'once',at:clock+MIN}})
    const old = service.save({botId:bot.id,name:'Late review',prompt:'Check deliveries.',schedule:{kind:'once',at:clock+2*MIN}})
    store.settings.update({background:{...store.settings.get().background,routinesPaused:true}})
    service.start(); clock=r.nextRunAt!; service.tick()
    expect(service.runs({routineId:r.id})[0]).toMatchObject({status:'skipped',summary:expect.stringContaining('paused')})
    store.settings.update({background:{...store.settings.get().background,routinesPaused:false}})
    clock = old.nextRunAt!+CATCH_UP_WINDOW_MS+1
    const reopened = make(); reopened.start()
    expect(reopened.runs({routineId:old.id})[0]).toMatchObject({status:'skipped',summary:expect.stringContaining('Missed')})
    expect(runtime.calls).toHaveLength(0)
    void reopened.shutdown()
  })

  it('keeps a one-time occurrence armed when storing its receipt fails', () => {
    const at=clock+MIN
    const r=service.save({botId:bot.id,name:'One-time handoff',prompt:'Review',schedule:toSchedule({once_on:'2027-01-15',at:'09:00'})})
    expect(r.schedule.kind).toBe('once')
    const armed=service.save({...r,schedule:{kind:'once',at}})
    store.db.exec("create trigger fail_one before insert on routine_runs begin select raise(abort,'receipt unavailable'); end")
    expect(()=>store.routines.claimOnce(at,{routineId:r.id,botId:bot.id,trigger:'schedule',status:'running',startedAt:at})).toThrow('receipt unavailable')
    expect(store.routines.get(armed.id)?.nextRunAt).toBe(at)
    expect(store.routines.runs({routineId:r.id})).toEqual([])
    expect(()=>toSchedule({once_on:'2027-02-30',at:'09:00'})).toThrow('does not exist')
    expect(()=>toSchedule({once_on:'2027-02-20',at:'09:00',days:['fri']})).toThrow('only')
  })

  it('starts a one-time occurrence after an overlapping manual run finishes', async () => {
    let nextDelay: number | undefined
    let pendingTick: (() => void) | undefined
    service = createRoutineService({ store, runtime, bus, now: () => clock,
      setTimer: (fn, delay) => { pendingTick = fn; nextDelay = delay; return 1 },
      clearTimer: () => { pendingTick = undefined; nextDelay = undefined } })
    const planned = clock + MIN
    const r = service.save({ botId: bot.id, name: 'Pickup', prompt: 'Review the pickup', schedule: { kind: 'once', at: planned } })
    service.start()
    service.runNow(r.id)
    clock = planned
    service.tick()
    service.tick()
    expect(store.routines.get(r.id)?.nextRunAt).toBe(planned)
    expect(runtime.calls.map(c => c.via)).toEqual(['manual'])
    expect(nextDelay).toBeGreaterThan(0)
    runtime.calls[0]!.finish()
    await service.idle()
    expect(nextDelay).toBe(0)
    pendingTick!()
    service.tick()
    expect(runtime.calls.map(c => c.via)).toEqual(['manual', 'schedule'])
    expect(store.routines.get(r.id)?.nextRunAt).toBeUndefined()
    runtime.calls[1]!.finish()
    await service.idle()
    expect(service.runs({ routineId: r.id }).map(run => run.status)).toEqual(['done', 'done'])
  })

  it('runs a routine when it is due, records the run and plans the next one', async () => {
    const r = service.save({ botId: bot.id, name: 'Hourly', prompt: 'Check things', schedule: { kind: 'interval', everyMinutes: 60 } })
    service.start()
    service.tick()
    expect(runtime.calls).toHaveLength(0)

    clock = r.nextRunAt! + 5_000
    service.tick()
    expect(runtime.calls).toMatchObject([{ botId: bot.id, text: 'Check things', via: 'schedule' }])
    expect(service.runs({ routineId: r.id })[0]).toMatchObject({ status: 'running', trigger: 'schedule' })
    // The grid holds: next run is an hour after the planned time, not after the late start.
    expect(store.routines.get(r.id)!.nextRunAt).toBe(r.nextRunAt! + 60 * MIN)

    runtime.calls[0]!.finish()
    await service.idle()
    expect(service.runs({ routineId: r.id })[0]).toMatchObject({ status: 'done', summary: expect.stringContaining('Done it.'), acceptance: { status: 'unverified' }, conversationId: 'dm1', entryId: 'e1' })
    expect(store.routines.get(r.id)!.lastRunAt).toBe(clock)
  })

  it('skips a planned run while the previous one is still going', () => {
    const r = service.save({ botId: bot.id, name: 'Often', prompt: 'Go', schedule: { kind: 'interval', everyMinutes: 5 } })
    service.start()
    clock = r.nextRunAt!
    service.tick()
    clock += 5 * MIN
    service.tick()
    expect(runtime.calls).toHaveLength(1)
    expect(service.runs({ routineId: r.id }).map((x) => x.status)).toEqual(['skipped', 'running'])
    expect(() => service.runNow(r.id)).toThrow('already running')
  })

  it('persists a monthly date, runs once when due, and replans after a short month', async () => {
    clock = new Date(2027, 0, 31, 9).getTime()
    const r = service.save({ botId: bot.id, name: 'Month review', prompt: 'Read the local monthly report', schedule: { kind: 'monthly', time: '10:00', dayOfMonth: 31, months: EVERY_MONTH } })
    expect(store.routines.get(r.id)?.schedule).toEqual(r.schedule)
    expect(r.nextRunAt).toBe(new Date(2027, 0, 31, 10).getTime())
    service.start()
    clock = r.nextRunAt! + MIN
    service.tick()
    service.tick()
    expect(runtime.calls).toHaveLength(1)
    expect(runtime.calls[0]).toMatchObject({ text: 'Read the local monthly report', via: 'schedule' })
    expect(store.routines.get(r.id)?.nextRunAt).toBe(new Date(2027, 1, 28, 10).getTime())
    runtime.calls[0]!.finish()
    await service.idle()

    clock = new Date(2027, 1, 28, 10).getTime()
    service.tick()
    expect(runtime.calls).toHaveLength(2)
    expect(store.routines.get(r.id)?.nextRunAt).toBe(new Date(2027, 2, 31, 10).getTime())
    runtime.calls[1]!.finish()
    await service.idle()
  })

  it('keeps monthly drafts off and replans only when their schedule is enabled or changed', () => {
    const r = service.save({ botId: bot.id, name: 'Quarter review', prompt: 'Review approved reports', schedule: { kind: 'monthly', time: '08:00', dayOfMonth: 1, months: [1, 4, 7, 10] }, enabled: false })
    service.start()
    expect(store.routines.get(r.id)?.nextRunAt).toBeUndefined()
    service.tick()
    expect(runtime.calls).toHaveLength(0)
    const enabled = service.save({ ...r, enabled: true })
    expect(enabled.nextRunAt).toBe(new Date(2027, 0, 1, 8).getTime())
    const edited = service.save({ ...enabled, schedule: { kind: 'monthly', time: '09:00', dayOfMonth: 20, months: [10, 11, 12] } })
    expect(edited.nextRunAt).toBe(new Date(2026, 9, 20, 9).getTime())
    const disabled = service.save({ ...edited, enabled: false })
    expect(disabled.nextRunAt).toBeUndefined()
    expect(runtime.calls).toHaveLength(0)
  })

  it('retains the existing monthly catch-up window without replaying missed months', async () => {
    clock = new Date(2026, 9, 1, 7).getTime()
    const recent = service.save({ botId: bot.id, name: 'Recent month', prompt: 'Recent', schedule: { kind: 'monthly', time: '08:00', dayOfMonth: 1, months: EVERY_MONTH } })
    const old = service.save({ botId: bot.id, name: 'Old month', prompt: 'Old', schedule: { kind: 'monthly', time: '08:00', dayOfMonth: 1, months: EVERY_MONTH } })
    store.routines.update(old.id, { nextRunAt: new Date(2026, 5, 1, 8).getTime() })
    clock = recent.nextRunAt! + 2 * 60 * MIN
    service.start()
    service.tick()
    expect(runtime.calls.map(call => [call.text, call.via])).toEqual([['Recent', 'catch-up']])
    expect(service.runs({ routineId: old.id })).toMatchObject([{ status: 'skipped', trigger: 'catch-up' }])
    expect(store.routines.get(recent.id)?.nextRunAt).toBe(new Date(2026, 10, 1, 8).getTime())
    expect(store.routines.get(old.id)?.nextRunAt).toBe(new Date(2026, 10, 1, 8).getTime())
    runtime.calls[0]!.finish()
    await service.idle()
  })

  it('lets monthly runs pass while paused and prevents overlapping monthly runs', () => {
    const r = service.save({ botId: bot.id, name: 'Month review', prompt: 'Review', schedule: { kind: 'monthly', time: '08:00', dayOfMonth: 1, months: EVERY_MONTH } })
    store.settings.update({ background: { ...store.settings.get().background, routinesPaused: true } })
    service.start()
    clock = r.nextRunAt!
    service.tick()
    expect(runtime.calls).toHaveLength(0)
    expect(service.runs({ routineId: r.id })).toHaveLength(0)
    expect(store.routines.get(r.id)?.nextRunAt).toBe(new Date(2026, 11, 1, 8).getTime())
    store.settings.update({ background: { ...store.settings.get().background, routinesPaused: false } })
    clock = store.routines.get(r.id)!.nextRunAt!
    service.tick()
    clock = store.routines.get(r.id)!.nextRunAt!
    service.tick()
    expect(runtime.calls).toHaveLength(1)
    expect(service.runs({ routineId: r.id }).map(run => run.status)).toEqual(['skipped', 'running'])
  })

  it('catches up a recent missed run once at start, and skips an old one', () => {
    const recent = service.save({ botId: bot.id, name: 'Recent', prompt: 'A', schedule: { kind: 'daily', time: '08:00', days: [0, 1, 2, 3, 4, 5, 6] } })
    const old = service.save({ botId: bot.id, name: 'Old', prompt: 'B', schedule: { kind: 'interval', everyMinutes: 60 * 24 } })
    // The app was closed past both planned runs.
    clock = recent.nextRunAt! + 2 * 60 * MIN
    store.routines.update(old.id, { nextRunAt: clock - CATCH_UP_WINDOW_MS - MIN })

    const restarted = make()
    restarted.start()
    expect(runtime.calls.map((c) => [c.text, c.via])).toEqual([['A', 'catch-up']])
    expect(restarted.runs({ routineId: old.id })[0]).toMatchObject({ status: 'skipped', trigger: 'catch-up' })
    expect(store.routines.get(recent.id)!.nextRunAt).toBe(at(8, 0) + 24 * 60 * MIN)
    void restarted.shutdown()
  })

  it('lets planned runs pass while routines are paused', () => {
    const r = service.save({ botId: bot.id, name: 'Paused', prompt: 'A', schedule: { kind: 'interval', everyMinutes: 30 } })
    store.settings.update({ background: { ...store.settings.get().background, routinesPaused: true } })
    service.start()
    clock = r.nextRunAt! + MIN
    service.tick()
    expect(runtime.calls).toHaveLength(0)
    expect(service.runs({ routineId: r.id })).toHaveLength(0)
    expect(store.routines.get(r.id)!.nextRunAt).toBeGreaterThan(clock)
    // Run now still works.
    service.runNow(r.id)
    expect(runtime.calls[0]!.via).toBe('manual')
  })

  describe.each(['paused', 'archived'] as const)('when the bot is %s', availability => {
    it('refuses manual and authenticated webhook runs before recording data or using quota', async () => {
      const r = service.save({ botId: bot.id, name: 'Hook', prompt: 'Read the event', schedule: { kind: 'manual' }, webhookEnabled: true })
      const token = service.newWebhookToken(r.id)
      const before = store.routines.get(r.id)
      store.bots.update(bot.id, { availability })
      const capture = vi.spyOn(acceptance, 'captureAcceptance')
      expect(() => service.runNow(r.id)).toThrow(availability)
      expect(() => service.triggerWebhook(r.id, 'wrong', '')).toThrow(expect.objectContaining({ status: 401 }))
      for (let i = 0; i <= WEBHOOK_RUNS_PER_HOUR; i++) {
        expect(() => service.triggerWebhook(r.id, token, 'Event details')).toThrow(expect.objectContaining({
          status: 409, message: expect.not.stringContaining(bot.name)
        }))
      }
      expect(capture).not.toHaveBeenCalled()
      expect(runtime.calls).toHaveLength(0)
      expect(service.runs({ routineId: r.id })).toEqual([])
      expect(store.routines.get(r.id)).toEqual(before)
      store.bots.update(bot.id, { availability: 'active' })
      expect(service.triggerWebhook(r.id, token, 'New event').trigger).toBe('webhook')
      runtime.calls[0]!.finish()
      await service.idle()
    })

    it.each(['schedule', 'catch-up'] as const)('skips a one-time %s and rearms recurring work without replay', async trigger => {
      const due = clock + 5 * MIN
      const draft = { botId: bot.id, name: 'Task', prompt: 'Review the day' }
      const once = service.save({ ...draft, schedule: { kind: 'once', at: due } })
      const recurring = service.save({ ...draft, schedule: { kind: 'interval', everyMinutes: 5 } })
      const peer = store.bots.create({ name: 'Sam' })
      service.save({ ...draft, botId: peer.id, schedule: { kind: 'once', at: due } })
      if (trigger === 'schedule') service.start()
      store.bots.update(bot.id, { availability })
      clock = due
      if (trigger === 'schedule') wake!()
      else service.start()
      expect(runtime.calls.map(call => call.botId)).toEqual([peer.id])
      expect(store.routines.get(once.id)?.nextRunAt).toBeUndefined()
      expect(store.routines.get(once.id)?.lastRunAt).toBeUndefined()
      expect(service.runs({ botId: bot.id })).toMatchObject([{
        routineId: once.id, status: 'skipped', summary: expect.stringContaining(availability), trigger, endedAt: clock
      }])
      expect(store.routines.get(recurring.id)?.lastRunAt).toBeUndefined()
      expect(store.routines.get(recurring.id)?.nextRunAt).toBe(due + 5 * MIN)
      runtime.calls[0]!.finish()
      await service.idle()
      store.bots.update(bot.id, { availability: 'active' })
      clock += 5 * MIN
      wake!()
      expect(runtime.calls.map(call => call.botId)).toEqual([peer.id, bot.id])
      expect(service.runs({ routineId: once.id })).toHaveLength(1)
      expect(service.runs({ routineId: recurring.id })[0]?.status).toBe('running')
      runtime.calls[1]!.finish()
      await service.idle()
    })
  })

  it('retains the global pause reason even when the bot is inactive and catch-up is late', () => {
    const r = service.save({ botId: bot.id, name: 'Review', prompt: 'Check the day', schedule: { kind: 'once', at: clock + MIN } })
    store.settings.update({ background: { ...store.settings.get().background, routinesPaused: true } })
    store.bots.update(bot.id, { availability: 'archived' })
    clock += CATCH_UP_WINDOW_MS + 2 * MIN
    service.start()
    expect(service.runs({ routineId: r.id })).toMatchObject([{ status: 'skipped', summary: 'Skipped: scheduled runs were paused.' }])
    expect(runtime.calls).toHaveLength(0)
  })

  it('maps a limited run to skipped with the reason', async () => {
    const r = service.save({ botId: bot.id, name: 'Limited', prompt: 'A', schedule: { kind: 'manual' } })
    service.runNow(r.id)
    runtime.calls[0]!.finish({ status: 'limited', reply: '', error: 'Stark reached its daily limit of 3 automatic runs.' })
    await service.idle()
    expect(service.runs({ routineId: r.id })[0]).toMatchObject({ status: 'skipped', summary: expect.stringContaining('Stark reached its daily limit of 3 automatic runs.'), acceptance: { status: 'unverified' } })
  })

  it('cancels a running run when the routine is deleted', async () => {
    const r = service.save({ botId: bot.id, name: 'Doomed', prompt: 'A', schedule: { kind: 'manual' } })
    service.runNow(r.id)
    service.delete(r.id)
    expect(runtime.calls[0]!.signal?.aborted).toBe(true)
    await service.idle()
    expect(service.list(bot.id)).toEqual([])
  })

  it('can prepare a token while the saved webhook stays off', async () => {
    const draft = { botId: bot.id, name: 'Hook', prompt: 'Handle the event', schedule: { kind: 'manual' as const } }
    const routine = service.save({ ...draft, webhookEnabled: false })
    const token = service.newWebhookToken(routine.id)
    expect(service.list(bot.id)).toMatchObject([{ id: routine.id, hasWebhookToken: true, webhookEnabled: false }])
    expect(() => service.triggerWebhook(routine.id, token, '')).toThrow(WebhookError)

    service.save({ ...draft, id: routine.id, webhookEnabled: true })
    expect(service.list(bot.id)).toMatchObject([{ id: routine.id, hasWebhookToken: true, webhookEnabled: true }])
    expect(service.triggerWebhook(routine.id, token, '').trigger).toBe('webhook')
    runtime.calls[0]!.finish()
    await service.idle()
  })

  it('checks webhook calls: address, token, size, rate and overlap', async () => {
    const r = service.save({ botId: bot.id, name: 'Hook', prompt: 'Handle the event', schedule: { kind: 'manual' }, webhookEnabled: true })
    const status = (fn: () => unknown) => {
      try {
        fn()
        return 0
      } catch (err) {
        return err instanceof WebhookError ? err.status : -1
      }
    }
    // No token yet: the routine does not accept webhooks.
    expect(status(() => service.triggerWebhook(r.id, 'anything', ''))).toBe(404)
    const token = service.newWebhookToken(r.id)
    expect(token).toMatch(/^fbr_/)
    expect(store.routines.get(r.id)!.hasWebhookToken).toBe(true)
    expect(status(() => service.triggerWebhook('nope', token, ''))).toBe(404)
    expect(status(() => service.triggerWebhook(r.id, 'wrong', ''))).toBe(401)
    expect(status(() => service.triggerWebhook(r.id, token, 'x'.repeat(20_000)))).toBe(413)

    const run = service.triggerWebhook(r.id, token, 'order #42 shipped')
    expect(run.trigger).toBe('webhook')
    expect(runtime.calls[0]!.text).toContain('Handle the event')
    expect(runtime.calls[0]!.text).toContain('<<<WEBHOOK DATA\norder #42 shipped\nWEBHOOK DATA>>>')
    expect(status(() => service.triggerWebhook(r.id, token, ''))).toBe(409)
    runtime.calls[0]!.finish()
    await service.idle()

    for (let i = 1; i < WEBHOOK_RUNS_PER_HOUR; i++) {
      service.triggerWebhook(r.id, token, '')
      runtime.calls.at(-1)!.finish()
      await service.idle()
    }
    expect(status(() => service.triggerWebhook(r.id, token, ''))).toBe(429)
    clock += 61 * MIN
    expect(status(() => service.triggerWebhook(r.id, token, ''))).toBe(0)

    // A new token replaces the old one; turning webhooks off closes the door.
    const fresh = service.newWebhookToken(r.id)
    runtime.calls.at(-1)!.finish()
    await service.idle()
    expect(status(() => service.triggerWebhook(r.id, token, ''))).toBe(401)
    service.save({ ...r, webhookEnabled: false })
    expect(status(() => service.triggerWebhook(r.id, fresh, ''))).toBe(404)
  })

  it('closes runs a crash left running', () => {
    const r = service.save({ botId: bot.id, name: 'Crash', prompt: 'A', schedule: { kind: 'manual' } })
    store.routines.startRun({ routineId: r.id, botId: bot.id, trigger: 'manual', status: 'running', startedAt: clock })
    const restarted = make()
    restarted.start()
    expect(restarted.runs({ routineId: r.id })[0]).toMatchObject({ status: 'cancelled', error: 'faibots closed during the run' })
    void restarted.shutdown()
  })

  it('goes away with its bot', () => {
    service.save({ botId: bot.id, name: 'Mine', prompt: 'A', schedule: { kind: 'manual' } })
    store.bots.delete(bot.id)
    expect(service.list()).toEqual([])
  })

  describe('bot tools', () => {
    it('turns the tool schedule into a routine schedule', () => {
      expect(toSchedule({ at: '08:00', days: ['mon', 'tue', 'wed', 'thu', 'fri'] })).toEqual({ kind: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] })
      expect(toSchedule({ at: '18:30' })).toEqual({ kind: 'daily', time: '18:30', days: [0, 1, 2, 3, 4, 5, 6] })
      expect(toSchedule({ every_minutes: 60 })).toEqual({ kind: 'interval', everyMinutes: 60 })
      expect(toSchedule({})).toEqual({ kind: 'manual' })
      expect(() => toSchedule({ every_minutes: 60, at: '08:00' })).toThrow('not both')
      expect(toSchedule({ at: '8:00', day_of_month: 1 })).toEqual({ kind: 'monthly', time: '08:00', dayOfMonth: 1, months: EVERY_MONTH })
      expect(toSchedule({ at: '09:00', day_of_month: 31, months: [11, 2, 5, 8, 2] })).toEqual({ kind: 'monthly', time: '09:00', dayOfMonth: 31, months: [2, 5, 8, 11] })
      expect(() => toSchedule({ months: [1], at: '08:00' })).toThrow('need day_of_month and at')
      expect(() => toSchedule({ day_of_month: 1 })).toThrow('need day_of_month and at')
      expect(() => toSchedule({ day_of_month: 1, at: '08:00', every_minutes: 60 })).toThrow('cannot also use')
      expect(() => toSchedule({ day_of_month: 1, at: '08:00', days: ['mon'] })).toThrow('cannot also use')
      expect(() => toSchedule({ day_of_month: 1, at: '08:00', months: [] })).toThrow('at least one month')
    })

    it('creates an approved monthly tool routine while retaining ask permission and bot ownership', async () => {
      const [create] = routineTools(service)
      expect(create!.defaultPermission).toBe('ask')
      const input = { name: 'Monthly review', task: 'Read approved local reports', schedule: { at: '10:00', day_of_month: 1, months: [1, 4, 7, 10] } }
      expect(create!.summarize!(input, { bot } as never)).toContain('Jan, Apr, Jul, Oct on day 1 at 10:00')
      const result = await create!.execute(input, { bot } as never)
      expect(result.isError).toBeFalsy()
      expect(service.list(bot.id)).toMatchObject([{ createdBy: 'bot', schedule: { kind: 'monthly', time: '10:00', dayOfMonth: 1, months: [1, 4, 7, 10] }, webhookEnabled: false }])
      expect(runtime.calls).toHaveLength(0)
    })

    it.each([
      { at: '08:00', day_of_month: 0 },
      { at: '08:00', day_of_month: 32 },
      { at: '08:00', day_of_month: 1.5 },
      { at: '08:00', day_of_month: 1, months: [0] },
      { at: '08:00', day_of_month: 1, months: [13] },
      { at: '08:00', day_of_month: 1, months: ['1'] },
      { at: '08:00', day_of_month: 1, months: [] },
      { at: '08:00', months: [1] },
      { day_of_month: 1 },
      { at: '24:00', day_of_month: 1 },
      { at: '08:00', day_of_month: 1, days: [] },
      { at: '08:00', day_of_month: 1, every_minutes: 60 }
    ])('rejects an invalid monthly tool call without creating a routine: %j', async schedule => {
      const [create] = routineTools(service)
      const result = await create!.execute({ name: 'Invalid monthly job', task: 'Review', schedule }, { bot } as never)
      expect(result.isError).toBe(true)
      expect(service.list(bot.id)).toEqual([])
      expect(runtime.calls).toHaveLength(0)
    })

    it('lets a bot create, list and delete only its own routines', async () => {
      const other = store.bots.create({ name: 'Other' })
      service.save({ botId: other.id, name: 'Not yours', prompt: 'A', schedule: { kind: 'manual' } })
      const [create, list, remove] = routineTools(service)
      const ctx = { bot } as never
      const created = await create!.execute({ name: 'Brief', task: 'Brief me', schedule: { at: '08:00', days: ['mon'] } }, ctx)
      expect(created.isError).toBeFalsy()
      expect(created.content[0]).toMatchObject({ type: 'text', text: expect.stringContaining('Mon at 08:00') })
      const mine = service.list(bot.id)
      expect(mine).toMatchObject([{ name: 'Brief', createdBy: 'bot' }])
      service.save({...mine[0]!,webhookEnabled:true})
      const token = service.newWebhookToken(mine[0]!.id)

      const listed = await list!.execute({}, ctx)
      expect(listed.content[0]).toMatchObject({ text: expect.stringContaining('Brief') })
      expect(listed.content[0]).toMatchObject({ text: expect.not.stringContaining('Not yours') })
      expect(listed.content[0]).toMatchObject({ text: expect.stringContaining('webhook configured') })
      expect(JSON.stringify(listed)).not.toContain(token)

      const theirs = service.list(other.id)[0]!
      expect((await remove!.execute({ id: theirs.id }, ctx)).isError).toBe(true)
      expect((await remove!.execute({ id: mine[0]!.id }, ctx)).isError).toBeFalsy()
      expect(service.list(bot.id)).toEqual([])
      expect(service.list(other.id)).toHaveLength(1)
    })
  })
})
