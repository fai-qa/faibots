import { describe, expect, it } from 'vitest'
import type { ActivityRecord } from '@shared/activity'
import { activityStateLabel, mergeActivity, readActivityFilters } from './activity-model'

describe('Activity view state', () => {
  it('restores valid filters and tolerates damaged local view preferences', () => {
    expect(readActivityFilters('{')).toEqual({ kind: '', status: '', search: '' })
    expect(readActivityFilters('null')).toEqual({ kind: '', status: '', search: '' })
    expect(readActivityFilters('{"kind":"workflow"}').kind).toBe('workflow')
    expect(readActivityFilters('{"kind":"workflow"}', true).kind).toBe('')
    expect(activityStateLabel('interrupted')).toContain('Check the last step')
    expect(readActivityFilters(JSON.stringify({ kind: 'action', status: 'attention', search: 'fixture' }))).toEqual({ kind: 'action', status: 'attention', search: 'fixture' })
    expect(readActivityFilters(JSON.stringify({ kind: 'secret', status: 'fake', search: 'x'.repeat(300) }))).toEqual({ kind: '', status: '', search: 'x'.repeat(200) })
  })
  it('deduplicates overlapping pages without reverting cancellation to an older active record', () => {
    const make = (key: string, updatedAt: number, state: string): ActivityRecord => ({ key, id: key, updatedAt, state, kind: 'work', status: state === 'cancelled' ? 'cancelled' : 'active', title: 'Fixture', summary: '' })
    const cancelled = make('work:a', 200, 'cancelled')
    expect(mergeActivity([cancelled], [make('work:a', 100, 'active'), make('work:z', 200, 'active')])).toEqual([make('work:z', 200, 'active'), cancelled])
    expect(activityStateLabel('unknown')).toMatch(/review required/)
    expect(activityStateLabel('reconciliation_required')).toMatch(/interruption/)
  })
})
