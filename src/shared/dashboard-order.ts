export interface DashboardMove {
  before: string[]
  after: string[]
}

/** Only participating cards trade places. A filtered-out card keeps its original slot. */
export function applyDashboardMove(order: string[], { before, after }: DashboardMove): string[] {
  const selected = new Set(before)
  if (before.length < 2 || before.length > 200 || selected.size !== before.length ||
      after.length !== before.length || new Set(after).size !== after.length || after.some(id => !selected.has(id))) {
    throw new Error('Choose a valid set of cards to move.')
  }
  const current = order.filter(id => selected.has(id))
  if (current.length !== before.length || current.some((id, index) => id !== before[index])) {
    throw new Error('The dashboard layout changed. Try the move again.')
  }
  let index = 0
  return order.map(id => selected.has(id) ? after[index++]! : id)
}

export function moveCardTo(order: string[], id: string, index: number): string[] {
  const next = order.filter(item => item !== id)
  next.splice(index, 0, id)
  return next
}
