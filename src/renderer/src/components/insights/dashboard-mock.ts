import { cardFields } from '@shared/dashboard-validation'
import { initialDashboardCards, type DashboardInvoke } from '@shared/dashboard'

type Handlers = { [C in keyof DashboardInvoke]: (req: DashboardInvoke[C]['req']) => DashboardInvoke[C]['res'] }
export function dashboardMockHandlers(changed: () => void): Handlers {
  const cards = initialDashboardCards()
  return {
    'dashboard:list': () => structuredClone(cards),
    'dashboard:add': req => {
      if (cards.length >= 200) throw new Error('The dashboard holds 200 cards.')
      const card = { ...cardFields.parse(req), id: crypto.randomUUID(), wide: req.content.kind === 'chart' && !!req.content.series?.length, updatedAt: Date.now() }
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
