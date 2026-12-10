import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ReportCard, ReportInvoke, ReportSummary } from '@shared/dashboard-report'
import { authoredContent } from '@shared/dashboard-validation'
import type { EventBus } from '../contracts'
import { num, str, transaction, type Db, type Row } from '../store/db'
import { defineTool, errorResult, textResult } from '../tools/define'

const id = z.string().min(1).max(128)
const selectedCards = z.array(z.object({ id, updatedAt: z.number().int().nonnegative().optional() })).min(1).max(24)
  .refine(cards => new Set(cards.map(c => c.id)).size === cards.length, 'Choose distinct cards.')
const fields = z.object({ title: z.string().trim().min(1).max(100), summary: z.string().trim().max(1000), cards: selectedCards })
const selectSummary = 'select id,title,summary,created_at,card_count from dashboard_reports'
function summary(row: Row): ReportSummary {
  return { id: str(row.id), title: str(row.title), summary: str(row.summary), createdAt: num(row.created_at), cardCount: num(row.card_count) }
}

function publish(db: Db, request: string, input: z.infer<typeof fields>, owner?: { botId: string; conversationId: string }) {
  return transaction(db, () => {
    const prior = db.prepare(selectSummary + ' where request_key=?').get(request)
    if (prior) return summary(prior)
    const receipt = db.prepare('select 1 from dashboard_report_receipts where request_key=?').get(request)
    if (receipt) throw Error('The earlier report was published and has since been removed.')
    const rows = db.prepare('select count(*) as n from dashboard_reports').get()
    if (num(rows?.n) >= 300) throw Error('The library holds 300 reports. Remove an older report to publish another.')
    const read = db.prepare('select * from dashboard_cards where id=?')
    const cards: ReportCard[] = input.cards.map(reference => {
      const row = read.get(reference.id)
      if (!row || (owner && (row.bot_id !== owner.botId || row.conversation_id !== owner.conversationId)))
        throw Error('A selected card is unavailable here. Review the current cards and try again.')
      if (reference.updatedAt !== undefined && reference.updatedAt !== num(row.updated_at))
        throw Error('A selected card changed. Close this preview and review its latest values.')
      const value = authoredContent.safeParse(JSON.parse(str(row.content)))
      if (!value.success) throw Error('Choose a saved chart, number or note for the report.')
      return { title: str(row.title), updatedAt: num(row.updated_at), content: value.data }
    })
    const result = { id: randomUUID(), title: input.title, summary: input.summary, createdAt: Date.now(), cardCount: cards.length }
    db.prepare('insert into dashboard_reports(id,title,summary,created_at,card_count,cards,request_key) values (?,?,?,?,?,?,?)')
      .run(result.id, result.title, result.summary, result.createdAt, cards.length, JSON.stringify(cards), request)
    db.prepare('insert into dashboard_report_receipts values (?)').run(request)
    return result
  })
}

export function reportHandlers(db: Db, bus: EventBus): { [K in keyof ReportInvoke]: (req: ReportInvoke[K]['req']) => ReportInvoke[K]['res'] } {
  return {
    'reports:list': () => db.prepare(selectSummary + ' order by created_at desc,rowid desc').all().map(summary),
    'reports:get': req => {
      const row = db.prepare('select * from dashboard_reports where id=?').get(id.parse(req.id))
      if (!row) throw Error('This report is no longer in the library.')
      return { ...summary(row), cards: JSON.parse(str(row.cards)) as ReportCard[] }
    },
    'reports:publish': req => {
      const parsed = fields.extend({ requestId: z.string().uuid() }).parse(req)
      if (parsed.cards.some(card => card.updatedAt === undefined)) throw Error('Review every selected card before publishing.')
      const result = publish(db, 'owner/'+parsed.requestId, parsed)
      bus.emit('dashboard:changed', {})
      return result
    },
    'reports:remove': req => {
      db.prepare('delete from dashboard_reports where id=?').run(id.parse(req.id))
      bus.emit('dashboard:changed', {})
    }
  }
}

export function publishDashboardReportTool(db: Db, bus: EventBus) {
  return defineTool({
    name: 'publish_dashboard_report', source: 'faibots', activityLabel: 'Publishing a report to Library', defaultPermission: 'ask',
    description: 'Publish a fixed report to the local workspace Library from saved dashboard cards authored by this bot in this chat. Supply the card ids in reading order and a brief grounded in those cards. The owner can download the report as an offline HTML page.',
    schema: z.object({ title: fields.shape.title, summary: fields.shape.summary, cardIds: z.array(id).min(1).max(24) }),
    summarize: req => 'Publish “' + req.title + '” to the workspace Library with ' + req.cardIds.length + ' cards',
    async execute(req, ctx) {
      try {
        if (ctx.signal.aborted) throw Error('The request was cancelled.')
        const input = fields.parse({ ...req, cards: req.cardIds.map(id => ({ id })) })
        const key = JSON.stringify([ctx.conversation.id, ctx.bot.id, ctx.turnId, ctx.actionId ?? ctx.callId])
        const report = publish(db, key, input, { botId: ctx.bot.id, conversationId: ctx.conversation.id })
        bus.emit('dashboard:changed', {})
        return textResult('Published report ' + report.id + ' to the local Library.')
      } catch (err) { return errorResult(err instanceof Error ? err.message : String(err)) }
    }
  })
}
