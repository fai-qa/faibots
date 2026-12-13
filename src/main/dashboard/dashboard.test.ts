import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ToolContext } from '../contracts'
import { openDatabase, type Db } from '../store/db'
import { fakeBus } from '../store/test-helpers'
import { dashboardHandlers, dashboardTool, listDashboardCardsTool } from './dashboard'

function context(overrides: Partial<ToolContext> = {}): ToolContext {
  return { bot: { id: 'researcher' }, conversation: { id: 'research-chat' }, turnId: 'turn-1',
    callId: 'call-1', actionId: 'host-action', signal: new AbortController().signal, ...overrides } as ToolContext
}
const note = { title: 'Review notes', content: { kind: 'note' as const, text: 'Two exhibits need review.' } }
const chart = { title: 'Completed reviews', content: { kind: 'chart' as const, points: [{ label: 'Monday', value: 3 }, { label: 'Tuesday', value: 2 }] } }

describe('durable dashboard cards', () => {
  let db: Db
  const bus = fakeBus()
  beforeEach(() => { db = openDatabase(':memory:'); bus.events.length = 0 })
  afterEach(() => db.close())
  it('persists a filtered multi-position move and undo across reopen without changing hidden slots or card revisions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'faibots-placement-'))
    const path = join(dir, 'board.db')
    try {
      const first = openDatabase(path)
      let before: string[], after: string[], original: string[]
      try {
        const api = dashboardHandlers(first, bus)
        const board = api['dashboard:add']({ title: 'Task board', content: { kind: 'live', feed: 'tasks' } })
        expect(board.wide).toBe(true)
        const cards = api['dashboard:list']()
        original = cards.map(c => c.id)
        before = [original[0]!, original[2]!, original[4]!]
        after = [before[1]!, before[2]!, before[0]!]
        api['dashboard:reorder']({ before, after })
        expect(api['dashboard:list']().map(c => c.id)).toEqual([after[0], original[1], after[1], original[3], after[2], original[5]])
        expect(api['dashboard:list']().find(c => c.id === board.id)?.updatedAt).toBe(board.updatedAt)
        const count = bus.of('dashboard:changed').length
        expect(() => api['dashboard:reorder']({ before, after })).toThrow(/layout changed/)
        expect(() => api['dashboard:reorder']({ before: after, after: [after[0]!, after[0]!, after[2]!] })).toThrow(/valid/)
        expect(bus.of('dashboard:changed')).toHaveLength(count)
      } finally { first.close() }
      const reopened = openDatabase(path)
      try {
        const api = dashboardHandlers(reopened, bus)
        expect(api['dashboard:list']().filter(c => before.includes(c.id)).map(c => c.id)).toEqual(after)
        const added = api['dashboard:add'](note)
        api['dashboard:reorder']({ before: after, after: before })
        expect(api['dashboard:list']().map(c => c.id)).toEqual([added.id, ...original])
      } finally { reopened.close() }
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('persists user cards and their order, width and edits across a database reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'faibots-board-'))
    const path = join(dir, 'board.db')
    try {
      const first = openDatabase(path)
      const id = (() => {
        try {
          const handlers = dashboardHandlers(first, bus)
          const card = handlers['dashboard:add'](note)
          handlers['dashboard:edit']({ id: card.id, fields: { title: 'Target', content: { kind: 'number', value: -2.5, unit: '%' } } })
          handlers['dashboard:layout']({ id: card.id, action: 'later' })
          handlers['dashboard:layout']({ id: card.id, action: 'wider' })
          return card.id
        } finally { first.close() }
      })()
      const reopened = openDatabase(path)
      try {
        const handlers = dashboardHandlers(reopened, bus)
        const cards = handlers['dashboard:list']()
        expect(cards[1]).toMatchObject({ id, title: 'Target', wide: true, content: { kind: 'number', value: -2.5, unit: '%' } })
        handlers['dashboard:layout']({ id, action: 'remove' })
        expect(handlers['dashboard:list']().map(card => card.id)).not.toContain(id)
      } finally { reopened.close() }
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('writes a bot chart once per host action and exposes its actual origin', async () => {
    const tool = dashboardTool(db, bus)
    const ctx = context()
    const result = await tool.execute(chart, ctx)
    expect(result.isError).toBeFalsy()
    expect(tool.defaultPermission).toBe('ask')
    expect((await tool.execute(chart, { ...ctx, callId: 'different-model-id' })).content).toEqual(result.content)
    const handlers = dashboardHandlers(db, bus)
    const botCards = handlers['dashboard:list']().filter(card => card.origin)
    expect(botCards).toHaveLength(1)
    expect(botCards[0]).toMatchObject({ ...chart, origin: { botId: 'researcher', conversationId: 'research-chat', turnId: 'turn-1' } })
    expect(bus.of('dashboard:changed').length).toBeGreaterThan(0)
    const id = botCards[0]!.id
    const edit = await tool.execute({ id, ...note }, context({ turnId: 'turn-2', actionId: 'action-2' }))
    expect(edit.isError).toBeFalsy()
    expect(handlers['dashboard:list']().find(r => r.id === id)).toMatchObject({ ...note, origin: { turnId: 'turn-2' } })
    expect(() => handlers['dashboard:edit']({ id, fields: note })).toThrow(/source chat/)
    handlers['dashboard:layout']({ id, action: 'remove' })
    expect((await tool.execute(chart, ctx)).isError).toBe(true)
    expect(handlers['dashboard:list']().filter(r => r.origin)).toEqual([])
  })

  it('rejects cross-chat and cross-bot updates and ignores forged provenance', async () => {
    const tool = dashboardTool(db, bus), handlers = dashboardHandlers(db, bus)
    await tool.execute({ ...note, botId: 'other', origin: { botId: 'other' } }, context())
    const original = handlers['dashboard:list']()[0]!
    expect(original.origin?.botId).toBe('researcher')
    const req = { id: original.id, ...chart }
    const otherChat = { id: 'other' } as ToolContext['conversation']
    const otherBot = { id: 'other' } as ToolContext['bot']
    const foreign = await tool.execute(req, context({ conversation: otherChat }))
    expect(foreign.isError).toBe(true)
    expect(JSON.stringify(foreign.content)).toContain('List the cards saved by this bot in this chat')
    expect((await tool.execute(req, context({ bot: otherBot }))).content).toEqual(foreign.content)
    expect(handlers['dashboard:list']()[0]).toEqual(original)
    handlers['dashboard:layout']({ id: original.id, action: 'remove' })
    const removed = await tool.execute(req, context({ actionId: 'refresh-removed' }))
    expect(removed.isError).toBe(true)
    expect(removed.content).toEqual(foreign.content)
  })

  it('reads back only cards owned by the requesting bot from the current conversation', async () => {
    const tool = dashboardTool(db, bus)
    const ctx = context()
    await tool.execute(chart, ctx)
    const { id, updatedAt } = dashboardHandlers(db, bus)['dashboard:list']()[0]!
    const list = listDashboardCardsTool(db)
    expect((await list.execute({}, ctx)).content).toEqual([{ type: 'text', text: JSON.stringify({ cards: [{ id, title: chart.title, updatedAt }] }) }])
    expect((await list.execute({ id }, ctx)).content).toEqual([{ type: 'text', text: JSON.stringify({ id, ...chart, updatedAt }) }])
    for (const foreign of [context({ conversation: { ...ctx.conversation, id: 'another' } }), context({ bot: { ...ctx.bot, id: 'another' } })]) {
      expect((await list.execute({ id }, foreign)).isError).toBe(true)
      expect((await list.execute({}, foreign)).content).toEqual([{ type: 'text', text: '{"cards":[]}' }])
    }
  })

  it('refuses invalid series, oversized cards and cancelled writes', async () => {
    const tool = dashboardTool(db, bus), handlers = dashboardHandlers(db, bus)
    const before = handlers['dashboard:list']()
    expect((await tool.execute({ ...chart, content: { kind: 'chart', points: [] } }, context())).isError).toBe(true)
    expect((await tool.execute(note, context({ signal: AbortSignal.abort() }))).isError).toBe(true)
    expect(() => handlers['dashboard:add']({ ...note, title: 'x'.repeat(101) })).toThrow()
    expect(() => handlers['dashboard:add']({ ...chart, content: { kind: 'number', value: Infinity } })).toThrow()
    expect(handlers['dashboard:list']()).toEqual(before)
    expect(bus.events).toHaveLength(0)
  })

  it('keeps an empty board empty and rejects a repeat removal', () => {
    const handlers = dashboardHandlers(db, bus)
    for (const card of handlers['dashboard:list']()) handlers['dashboard:layout']({ id: card.id, action: 'remove' })
    expect(handlers['dashboard:list']()).toEqual([])
    expect(() => handlers['dashboard:layout']({ id: 'live-usage', action: 'remove' })).toThrow(/removed/)
  })
})
