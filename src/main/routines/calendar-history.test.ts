import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { calendarHistory } from './calendar-history'

it('counts retained days across bots independently of the bounded selected-day details', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('create table routine_runs (id text, bot_id text, routine_id text, started_at integer, status text, conversation_id text)')
    const insert = db.prepare("insert into routine_runs values (?, ?, 'r', ?, 'done', 'chat')")
    const start = new Date(2026, 11, 9).getTime(), day = new Date(2026, 11, 10).getTime(), end = new Date(2026, 11, 11).getTime()
    for (let i = 0; i < 104; i++) insert.run('run-' + i, 'a', day + i)
    insert.run('earlier', 'a', start + 1); insert.run('other', 'b', day); insert.run('outside', 'a', end)
    const result = calendarHistory(db, { from: start, to: end, day, botId: 'a' })
    expect(result.counts).toEqual({ '2026-12-09': 1, '2026-12-10': 104 })
    expect(result.runs).toHaveLength(100)
    expect(result.samples).toHaveLength(4)
    expect(result.samples?.[0]).toMatchObject({startedAt:start+1,routineId:'r',status:'done'})
    expect(result.runs[0]).toMatchObject({ id: 'run-103', conversationId: 'chat' })
    expect(() => calendarHistory(db, { from: start, to: end, day: end })).toThrow('dates')
  } finally { db.close() }
})
