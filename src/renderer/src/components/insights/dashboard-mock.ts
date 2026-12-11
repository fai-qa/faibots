import type { DashboardReport, ReportInvoke } from '@shared/dashboard-report'
import { cardFields } from '@shared/dashboard-validation'
import { applyDashboardMove } from '@shared/dashboard-order'
import { initialDashboardCards, type DashboardInvoke, type LinkedCsvInvoke } from '@shared/dashboard'

type Ops = DashboardInvoke & LinkedCsvInvoke & ReportInvoke
type Handlers = { [C in keyof Ops]: (req: Ops[C]['req']) => Ops[C]['res'] }
export function dashboardMockHandlers(changed: () => void): Handlers {
  const cards = initialDashboardCards()
  const reports = new Map<string, DashboardReport>()
  return {
    'reports:list': () => Array.from(reports.values(), ({cards: _cards, ...summary}) => summary).reverse(),
    'reports:get': ({id}) => {
      const report = reports.get(id)
      if (!report) throw Error('Report unavailable.')
      return structuredClone(report)
    },
    'reports:publish': req => {
      const selected = req.cards.map(ref => {
        const card = cards.find(c => c.id === ref.id && c.updatedAt === ref.updatedAt)
        if (!card || card.content.kind === 'live') throw Error('The card is unavailable.')
        return {title:card.title,content:structuredClone(card.content),updatedAt:card.updatedAt}
      })
      const summary = {id:req.requestId,title:req.title,summary:req.summary,createdAt:Date.now(),cardCount:selected.length}
      reports.set(summary.id,{...summary,cards:selected})
      changed()
      return summary
    },
    'reports:remove': ({id}) => {reports.delete(id); changed()},
    'dashboard:list': () => structuredClone(cards),
    'dashboard:workflow-reviews': () => [],
    'dashboard:reorder': req => {
      const byId = new Map(cards.map(card => [card.id, card]))
      const ids = applyDashboardMove(cards.map(card => card.id), req)
      cards.splice(0, cards.length, ...ids.map(id => byId.get(id)!))
      changed()
    },
    'dashboard:choose-csv': () => { throw Error('Open the desktop app to link a local CSV file. You can import a snapshot here.') },
    'dashboard:add-linked': () => { throw Error('Linked files require the desktop app.') },
    'dashboard:refresh-linked': () => ({ status: 'failed', message: 'Linked files require the desktop app.' }),
    'dashboard:add': req => {
      if (cards.length >= 200) throw new Error('The dashboard holds 200 cards.')
      const card = { ...cardFields.parse(req), id: crypto.randomUUID(), wide: req.content.kind === 'live' ? req.content.feed === 'tasks' : req.content.kind === 'chart' && !!req.content.series?.length, updatedAt: Date.now() }
      cards.unshift(card)
      changed()
      return structuredClone(card)
    },
    'dashboard:edit': ({ id, fields }) => {
      const card = cards.find(item => item.id === id && !item.origin)
      if (!card) throw new Error('This card is unavailable for manual editing.')
      Object.assign(card, cardFields.parse(fields), { updatedAt: Date.now() })
      changed()
      return structuredClone(card)
    },
    'dashboard:layout': ({ id, action }) => {
      const index = cards.findIndex(card => card.id === id)
      if (index < 0) throw new Error('This card was already removed.')
      const card = cards[index]!
      if (action === 'remove') cards.splice(index, 1)
      else if (action === 'wider' || action === 'narrower') card.wide = action === 'wider'
      else {
        const dest = index + (action === 'earlier' ? -1 : 1)
        if (dest >= 0 && dest < cards.length) { cards.splice(index, 1); cards.splice(dest, 0, card) }
      }
      changed()
    }
  }
}
