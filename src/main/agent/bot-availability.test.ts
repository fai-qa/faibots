import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHarness, type Harness } from './testing/fakes'
import type { ToolResult } from '../contracts'

describe('paused and archived bots', () => {
  let h: Harness
  beforeEach(() => { h = createHarness() })
  afterEach(async () => { await h.runtime.shutdown(); h.cleanup() })

  it('keeps a serial group turn cancelled when the next participant is paused and immediately resumed', async () => {
    const first = h.bot('First'), second = h.bot('Second')
    const group = h.group([first, second], { parallel: false, maxRounds: 1 })
    h.engine.script('first', api => {
      h.services.store.bots.update(second.id, { availability: 'paused' })
      h.runtime.stopBot(second.id)
      h.services.store.bots.update(second.id, { availability: 'active' })
      api.say('Ready.')
    })
    await h.send(group.id, '@everyone compare')
    expect(h.engine.turns.map(t => t.botId)).toEqual([first.id])
  })

  it('never offers a durable permission for an inactive bot, even by id', async () => {
    const chief = h.bot('Lead', { toolPermissions: { send_to_agent: 'ask' } })
    const second = h.bot('Second', { availability: 'paused' })
    let result: ToolResult | undefined
    h.engine.script('lead', async api => {
      result = await api.tool('send_to_agent', { to: second.id, message: 'Read the file.' })
    })
    await h.send(h.runtime.openDm(chief.id).id, 'Review')
    expect(result).toMatchObject({ isError: true, outcome: 'denied', refusedBeforeRun: true })
    expect(h.services.bus.of('conv:entry').some(e => e.entry.approval)).toBe(false)
  })

  it('invalidates pending permission on pause, even after a resume', async () => {
    const chief = h.bot('Lead', { toolPermissions: { send_to_agent: 'ask' } })
    const second = h.bot('Second')
    h.engine.script('lead', async api => {
      await api.tool('send_to_agent', { to: second.id, message: 'Read the file.' })
    })
    const run = h.send(h.runtime.openDm(chief.id).id, 'Review')
    const card = () => h.services.bus.of('conv:entry').find(e => e.entry.approval)?.entry.approval
    await vi.waitFor(() => expect(card()).toBeDefined())
    h.services.store.bots.update(second.id, { availability: 'paused' })
    h.runtime.stopBot(second.id)
    h.services.store.bots.update(second.id, { availability: 'active' })
    h.services.approvals.resolve(card()!.approvalId, 'always')
    await run
    expect(h.engine.turns.map(t => t.botId)).toEqual([chief.id])
    expect(h.services.store.bots.get(chief.id)?.toolPermissions.send_to_agent).toBe('ask')
  })

  it.each(['paused', 'archived'] as const)('does not dispatch or silently redirect a %s recipient', async availability => {
    const chief = h.bot('Lead')
    const reader = h.bot('Reader')
    const dm = h.runtime.openDm(reader.id)
    const group = h.group([chief, reader], { turnPolicy: 'mentions' })
    h.services.store.bots.update(reader.id, { availability })
    await expect(h.send(dm.id, 'Private')).rejects.toThrow(availability)
    await expect(h.send(group.id, '@reader review')).rejects.toThrow(availability)
    await expect(h.runtime.runAutomated({ botId: reader.id, text: 'Run',
      trigger: { kind: 'workflow', workflowId: 'w', workflowName: 'Check', runId: 'r', stepId: 's', stepName: 'Draft' }
    })).rejects.toThrow(availability)
    expect(h.transcript(dm.id)).toHaveLength(0)
    expect(h.transcript(group.id)).toHaveLength(0)
    expect(() => h.group([chief, reader])).toThrow(availability)
    expect(h.engine.turns).toHaveLength(0)

    await h.send(group.id, '@everyone check')
    expect(h.engine.turns.map(t => t.botId)).toEqual([chief.id])
    expect(h.services.store.conversations.get(group.id)?.botIds).toContain(reader.id)
    h.services.store.bots.update(reader.id, { availability: 'active' })
    await h.send(group.id, '@reader review')
    expect(h.engine.turns.at(-1)?.botId).toBe(reader.id)
  })

  it('cancels active and queued turns for just the paused bot, even if it is immediately resumed', async () => {
    const one = h.bot('First'), two = h.bot('Second')
    const dm = h.runtime.openDm(one.id), other = h.runtime.openDm(two.id)
    const send = (id: string, clientNonce: string) => h.runtime.send({
      conversationId: id, text: 'Review', mentions: [], mentionsEveryone: false, attachmentPaths: [], clientNonce
    })
    let cancelled = false
    h.engine.script(one.handle, async api => { await api.untilAborted(); cancelled = true })
    await send(dm.id, 'one')
    await vi.waitFor(() => expect(h.engine.turns).toHaveLength(1))
    await send(dm.id, 'two')
    await send(other.id, 'three')
    h.services.store.bots.update(one.id, { availability: 'paused' })
    h.runtime.stopBot(one.id)
    h.services.store.bots.update(one.id, { availability: 'active' })
    await h.runtime.idle()
    expect(cancelled).toBe(true)
    expect(h.engine.turns.map(t => t.botId)).toEqual([one.id, two.id])
  })

  it('prevents assignment by exact ID while preserving the original messages and allowing a deliberate resume', async () => {
    const chief = h.bot('Chief')
    const reader = h.bot('Reader')
    const dm = h.runtime.openDm(chief.id)
    const results: ToolResult[] = []
    h.engine.script('chief', async api => {
      results.push(await api.tool('send_to_agent', { to: reader.id, message: 'Check this' }))
      api.say('Report')
    }).script('reader', api => api.say('Original result'))
    await h.send(dm.id, 'Check')
    const id = h.services.store.conversations.findExchange(chief.id, reader.id)!.id
    const before = h.transcript(id)
    expect(before).toEqual(['chief: Check this', 'reader: Original result'])
    h.services.store.bots.update(reader.id, { availability: 'archived' })
    await h.send(dm.id, 'Another check')
    expect(results[1]?.isError).toBe(true)
    expect(JSON.stringify(results[1])).toContain('archived')
    expect(h.transcript(id)).toEqual(before)
    h.services.store.bots.update(reader.id, { availability: 'active' })
    await h.send(dm.id, 'Try now')
    expect(h.engine.turns.filter(turn => turn.botId === reader.id)).toHaveLength(2)
  })
})
