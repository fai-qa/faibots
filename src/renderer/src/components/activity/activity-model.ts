import { ACTIVITY_KINDS, ACTIVITY_STATUSES, type ActivityKind, type ActivityRecord, type ActivityStatus } from '@shared/activity'

export interface ActivityFilters { kind: ActivityKind | ''; status: ActivityStatus | ''; search: string }
export const EMPTY_ACTIVITY_FILTERS: ActivityFilters = { kind: '', status: '', search: '' }

export function readActivityFilters(raw: string | null, botScoped = false): ActivityFilters {
  try {
    const value = JSON.parse(raw ?? '{}')
    return {
      kind: ACTIVITY_KINDS.includes(value.kind) && !(botScoped && value.kind === 'workflow') ? value.kind : '',
      status: ACTIVITY_STATUSES.includes(value.status) ? value.status : '',
      search: typeof value.search === 'string' ? value.search.slice(0, 200) : ''
    }
  } catch { return { ...EMPTY_ACTIVITY_FILTERS } }
}

export function mergeActivity(existing: ActivityRecord[], incoming: ActivityRecord[]): ActivityRecord[] {
  const byKey = new Map(existing.map(row => [row.key, row]))
  for (const row of incoming) {
    const previous = byKey.get(row.key)
    if (!previous || row.updatedAt >= previous.updatedAt) byKey.set(row.key, row)
  }
  return [...byKey.values()].sort((a, b) => b.updatedAt - a.updatedAt || (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))
}

export function activityStateLabel(state: string): string {
  const labels: Record<string, string> = {
    unknown: 'Outcome unknown — review required', reconciliation_required: 'Review required after interruption',
    needs_input: 'Needs your input', review: 'Ready for review', sent: 'Reply sent', pass: 'No reply needed',
    assigned: 'Assigned', answered: 'Answered', prepared: 'Prepared', claimed: 'Claimed',
    dispatched: 'Dispatched', recovering: 'Checking outcome', waiting: 'Waiting', active: 'Active',
    cancelled: 'Cancelled', denied: 'Denied', completed: 'Completed', accepted: 'Accepted',
    error: 'Failed', failed: 'Failed', skipped: 'Skipped', running: 'Running', done: 'Done',
    cancelling: 'Stopping', interrupted: 'Interrupted · Check the last step before starting again'
  }
  return labels[state] ?? state.replaceAll('_', ' ')
}
