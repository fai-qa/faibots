import type { DatabaseSync } from 'node:sqlite'
import type { InvokeMap } from '@shared/ipc'

type CalendarHistory = InvokeMap['routines:calendar-history']

/** Count every retained run in the visible weeks. Only load detail rows for the selected date. */
export function calendarHistory(db: DatabaseSync, request: CalendarHistory['req']): CalendarHistory['res'] {
  const { from, to, day, botId } = request
  const midnight = new Date(day)
  if (![from, to, day].every(Number.isSafeInteger) || !Number.isFinite(midnight.getTime()) ||
    to <= from || to - from > 43 * 86_400_000 || day < from || day >= to || new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate()).getTime() !== day) throw new Error('Invalid calendar dates.')
  if (botId !== undefined && (typeof botId !== 'string' || !botId || botId.length > 200)) throw new Error('Invalid bot.')
  const afterDay = new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() + 1).getTime()
  const clause = 'started_at >= ? and started_at < ?' + (botId ? ' and bot_id = ?' : '')
  const filter = botId ? [botId] : []
  const totals = db.prepare("select date(started_at / 1000.0, 'unixepoch', 'localtime') as day, count(*) as n from routine_runs where " + clause + ' group by day').all(from, to, ...filter)
  const samples = db.prepare(`select routine_id, started_at, status from (select routine_id,started_at,status,
    row_number() over(partition by date(started_at / 1000.0,'unixepoch','localtime') order by started_at desc,rowid desc) as n
    from routine_runs where ${clause}) where n<=3 order by started_at`).all(from,to,...filter)
  const rows = db.prepare('select id, routine_id, bot_id, started_at, status, conversation_id from routine_runs where ' + clause + ' order by started_at desc, rowid desc limit 100').all(day, Math.min(afterDay, to), ...filter)
  return {
    day, counts: Object.fromEntries(totals.map(row => [String(row.day), Number(row.n)])),
    samples: samples.map(row=>({routineId:String(row.routine_id),startedAt:Number(row.started_at),status:String(row.status)})),
    runs: rows.map(row => ({ id: String(row.id), botId: String(row.bot_id), routineId: String(row.routine_id), startedAt: Number(row.started_at),
      status: String(row.status), conversationId: row.conversation_id ? String(row.conversation_id) : undefined }))
  }
}
