import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { CardFields, DashboardCard, DashboardInvoke, LinkedCsvInvoke } from '@shared/dashboard'
import { applyDashboardMove } from '@shared/dashboard-order'
import { authoredContent, cardFields, dashboardContent, layoutAction } from '@shared/dashboard-validation'
import type { EventBus } from '../contracts'
import { num, str, transaction, type Db, type Row } from '../store/db'
import { defineTool, errorResult, textResult } from '../tools/define'

type Handlers = { [C in Exclude<keyof DashboardInvoke, keyof LinkedCsvInvoke>]: (req: DashboardInvoke[C]['req']) => DashboardInvoke[C]['res'] }

const cardSelect = `select c.*, s.filename, s.last_successful_at, s.last_attempt_at, s.error as source_error
  from dashboard_cards c left join dashboard_csv_sources s on s.card_id=c.id`

export function getDashboardCard(db: Db, id: string): DashboardCard | undefined {
  const row = db.prepare(cardSelect + ' where c.id=?').get(id)
  return row && record(row)
}

function record(row: Row): DashboardCard {
  return {
    id: str(row.id), title: str(row.title), wide: !!row.wide, updatedAt: num(row.updated_at),
    content: dashboardContent.parse(JSON.parse(str(row.content))),
    ...(row.filename && { linkedSource: { filename: str(row.filename), lastSuccessfulAt: num(row.last_successful_at),
      lastAttemptAt: num(row.last_attempt_at), ...(row.source_error && { error: str(row.source_error) }) } }),
    ...(row.bot_id && { origin: { botId: str(row.bot_id), conversationId: str(row.conversation_id), turnId: str(row.turn_id) } })
  }
}

export function addCard(db: Db, fields: CardFields, origin?: DashboardCard['origin']): string {
  if (num(db.prepare('select count(*) as count from dashboard_cards').get()?.count) >= 200) {
    throw new Error('The dashboard holds 200 cards. Remove a card before adding another.')
  }
  const id = randomUUID()
  db.prepare(`insert into dashboard_cards (id, title, content, position, wide, updated_at, bot_id, conversation_id, turn_id)
    select ?, ?, ?, coalesce(min(position), 1) - 1, ?, ?, ?, ?, ? from dashboard_cards`)
    .run(id, fields.title, JSON.stringify(fields.content), Number(fields.content.kind === 'live' ? fields.content.feed === 'tasks' : fields.content.kind === 'chart' && !!fields.content.series?.length), Date.now(), origin?.botId ?? null, origin?.conversationId ?? null, origin?.turnId ?? null)
  return id
}

export function dashboardHandlers(db: Db, bus: EventBus): Handlers {
  return {
    'dashboard:list': () => db.prepare(cardSelect + ' order by c.position,c.id').all().map(record),
    'dashboard:workflow-reviews': () => db.prepare(`
      select workflow_id, id, name,
        json_extract(snapshot, '$.steps[' || json_extract(snapshot, '$.cursor') || '].name') as step_name,
        json_extract(snapshot, '$.via') as via
      from workflow_runs where status='waiting' order by updated_at, id
    `).all().map(row => ({
      workflowId: str(row.workflow_id), runId: str(row.id), workflowName: str(row.name),
      stepName: str(row.step_name), webhook: row.via === 'webhook'
    })),
    'dashboard:reorder': req => {
      const ids = z.array(z.string().min(1).max(128)).min(2).max(200)
      const move = z.object({ before: ids, after: ids }).strict().parse(req)
      const changed = transaction(db, () => {
        const rows = db.prepare('select id,position from dashboard_cards order by position,id').all()
        const order = rows.map(row => str(row.id))
        const next = applyDashboardMove(order, move)
        const update = db.prepare('update dashboard_cards set position=? where id=?')
        next.forEach((id, index) => {
          if (id !== order[index]) update.run(rows[index]!.position!, id)
        })
        return next.some((id, index) => id !== order[index])
      })
      if (changed) bus.emit('dashboard:changed', {})
    },
    'dashboard:add': req => {
      const fields = cardFields.parse(req)
      const id = transaction(db, () => addCard(db, fields))
      bus.emit('dashboard:changed', {})
      return record(db.prepare('select * from dashboard_cards where id=?').get(id)!)
    },
    'dashboard:edit': req => {
      const { id, fields } = z.object({ id: z.string().min(1).max(128), fields: cardFields }).parse(req)
      if (db.prepare('select 1 from dashboard_csv_sources where card_id=?').get(id))
        throw new Error('Refresh this linked chart from its CSV file.')
      const result = db.prepare('update dashboard_cards set title=?, content=?, updated_at=max(updated_at+1,?) where id=? and bot_id is null')
        .run(fields.title, JSON.stringify(fields.content), Date.now(), id)
      if (!result.changes) throw new Error('This card is unavailable for manual editing. Use its source chat to update a bot-authored card.')
      bus.emit('dashboard:changed', {})
      return record(db.prepare('select * from dashboard_cards where id=?').get(id)!)
    },
    'dashboard:layout': req => {
      const { id, action } = z.object({ id: z.string().min(1).max(128), action: layoutAction }).parse(req)
      transaction(db, () => {
        const row = db.prepare('select position from dashboard_cards where id=?').get(id)
        if (!row) throw new Error('This card was already removed.')
        if (action === 'remove') db.prepare('delete from dashboard_cards where id=?').run(id)
        else if (action === 'wider' || action === 'narrower') {
          db.prepare('update dashboard_cards set wide=? where id=?').run(Number(action === 'wider'), id)
        } else {
          const neighbor = action === 'earlier'
            ? db.prepare('select id,position from dashboard_cards where position < ? order by position desc limit 1').get(row.position!)
            : db.prepare('select id,position from dashboard_cards where position > ? order by position limit 1').get(row.position!)
          if (neighbor) {
            const move = db.prepare('update dashboard_cards set position=? where id=?')
            move.run(neighbor.position!, id)
            move.run(row.position!, neighbor.id!)
          }
        }
      })
      bus.emit('dashboard:changed', {})
    }
  }
}

export function listDashboardCardsTool(db: Db) {
  return defineTool({
    name: 'list_dashboard_cards',
    description: 'List saved cards you authored in this conversation, with their id, title and updatedAt content revision. Read a card by id for its exact values and revision before publishing a report.',
    source: 'faibots', activityLabel: 'Checking saved dashboard cards', defaultPermission: 'always',
    schema: z.object({ id: z.string().min(1).max(128).optional() }),
    summarize: req => req.id ? 'Read the saved card from this chat' : 'List the dashboard cards from this chat',
    async execute(req, ctx) {
      if (ctx.signal.aborted) return errorResult('The request was cancelled.')
      const scope = [ctx.bot.id, ctx.conversation.id]
      if (req.id) {
        const row = db.prepare('select * from dashboard_cards where id=? and bot_id=? and conversation_id=?').get(req.id, ...scope)
        if (!row) return errorResult('This conversation has no matching card.')
        const { id, title, content, updatedAt } = record(row)
        return textResult(JSON.stringify({ id, title, content, updatedAt }))
      }
      const cards = db.prepare('select id,title,updated_at as updatedAt from dashboard_cards where bot_id=? and conversation_id=? order by position,id').all(...scope)
      return textResult(JSON.stringify({ cards }))
    }
  })
}

export function dashboardTool(db: Db, bus: EventBus) {
  return defineTool({
    name: 'save_dashboard_card',
    description: 'Pin a note, a numerical KPI with optional labeled comparison, or a bar/line/area/donut chart to the user’s Dashboard. For comparisons use labeled points for the primary series, and additional named series aligned to those labels. Use null for a missing value. Use values from the conversation or your observed data. Return the card id for updates. To refresh an existing card from this chat, supply its id and the new content.',
    source: 'faibots', activityLabel: 'Saving a dashboard card', defaultPermission: 'ask',
    schema: z.object({
      id: z.string().min(1).max(128).optional().describe('Existing card id for an update. Omit for a new card.'),
      title: z.string().trim().min(1).max(100), content: authoredContent.refine(value => value.kind !== 'chart' || !value.importInfo, 'Import receipts are created by the CSV importer.')
    }),
    summarize: req => `${req.id ? 'Update' : 'Add'} dashboard ${req.content.kind}: ${req.title}`,
    async execute(req, ctx) {
      try {
        if (ctx.signal.aborted) return errorResult('The request was cancelled.')
        const origin = { botId: ctx.bot.id, conversationId: ctx.conversation.id, turnId: ctx.turnId }
        const invocation = JSON.stringify([ctx.conversation.id, ctx.bot.id, ctx.turnId, ctx.actionId ?? ctx.callId])
        const id = transaction(db, () => {
          const receipt = db.prepare('select card_id from dashboard_tool_receipts where invocation=?').get(invocation)
          if (receipt) {
            const existing = db.prepare('select id from dashboard_cards where id=?').get(receipt.card_id!)
            if (!existing) throw new Error('The earlier request completed, and that card has since been removed.')
            return str(receipt.card_id)
          }
          let id = req.id
          if (id) {
            const edit = db.prepare(`update dashboard_cards set title=?,content=?,updated_at=max(updated_at+1,?),turn_id=?
              where id=? and bot_id=? and conversation_id=?`)
              .run(req.title, JSON.stringify(req.content), Date.now(), ctx.turnId, id, ctx.bot.id, ctx.conversation.id)
            if (!edit.changes) throw new Error('This card is unavailable to update here. List the cards saved by this bot in this chat to find a current card ID.')
          } else id = addCard(db, req, origin)
          db.prepare('insert into dashboard_tool_receipts (invocation,card_id) values (?,?)').run(invocation, id)
          return id
        })
        bus.emit('dashboard:changed', {})
        return textResult(`Saved dashboard card ${id}.`)
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err))
      }
    }
  })
}
