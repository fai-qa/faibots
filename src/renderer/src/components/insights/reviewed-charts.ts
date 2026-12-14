import type { DashboardCard } from '@shared/dashboard'
import { invoke } from '../../lib/bridge'

/** Compare the saved revision and last refresh outcome. Do not open files on export. */
export async function checkDraftCharts(cards: Pick<DashboardCard, 'id' | 'updatedAt' | 'linkedSource'>[]) {
  const linked = cards.filter(card => card.linkedSource)
  if (!linked.length) return
  const current = await invoke('dashboard:list', undefined)
  for (const card of linked) {
    const latest = current.find(item => item.id === card.id)
    if (!latest?.linkedSource || card.updatedAt !== latest.updatedAt || !!card.linkedSource?.error !== !!latest.linkedSource.error) {
      throw new Error('A linked chart or its refresh status changed. Reopen the preview to review the last saved values.')
    }
  }
}
