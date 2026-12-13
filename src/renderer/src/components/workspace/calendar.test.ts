import { describe, expect, it } from 'vitest'
import { canScheduleOn } from '@shared/routines'
import type { Routine } from '@shared/domain'
import { calendarDates, plansForDay } from './calendar'

const day = (d: number, h = 0, m = 0) => new Date(2027, 1, d, h, m)
const routine = (input: Partial<Routine>): Routine => ({ id: 'r', botId: 'b', name: 'Brief', prompt: 'Write', schedule: { kind: 'interval', everyMinutes: 30 }, enabled: true, createdBy: 'user', webhookEnabled: false, hasWebhookToken: false, createdAt: 0, updatedAt: 0, nextRunAt: +day(1, 10, 5), ...input })
describe('workspace calendar', () => {
  it('only offers creation on days with a future local minute', () => {
    expect(canScheduleOn(day(2), +day(3))).toBe(false)
    expect(canScheduleOn(day(3), +day(3, 23, 58))).toBe(true)
    expect(canScheduleOn(day(3), +day(3, 23, 59))).toBe(false)
    expect(canScheduleOn(day(4), +day(3, 23, 59))).toBe(true)
  })

  it('shows a one-time plan only on the correct local day across week and month navigation', () => {
    const when=+day(4,9), r = routine({schedule:{kind:'once',at:when},nextRunAt:when})
    const week=calendarDates(day(3),'week')
    expect(week).toHaveLength(7)
    expect(week[0]?.getDay()).toBe(1)
    expect(calendarDates(day(4),'day')).toEqual([day(4)])
    expect(week.flatMap(d=>plansForDay(d,[r],+day(1),false))).toEqual([{routine:r,first:when,count:1}])
    expect(plansForDay(day(5),[r],+day(5),false)).toEqual([])
  })
  it('renders a Monday-first grid of whole weeks even across New Year', () => {
    const dates = calendarDates(new Date(2027, 0, 6))
    expect(dates[0]?.getDay()).toBe(1)
    expect(dates.length % 7).toBe(0)
    expect(dates.filter(d => d.getMonth() === 0)).toHaveLength(31)
  })
  it('preserves the saved interval grid and excludes elapsed or paused work', () => {
    const items = [routine({}), routine({ enabled: false }), routine({ schedule: { kind: 'manual' } })]
    expect(plansForDay(day(1), items, +day(1, 22, 6), false)).toMatchObject([{ first: +day(1, 22, 35), count: 3 }])
    expect(plansForDay(day(1), items, +day(2), false)).toEqual([])
    expect(plansForDay(day(2), items, +day(1), true)).toEqual([])
  })
  it('does not invent occurrences before the saved first tick and honors short months', () => {
    expect(plansForDay(day(1), [routine({ nextRunAt: +day(3) })], +day(1), false)).toEqual([])
    const month = routine({ schedule: { kind: 'monthly', months: [1, 2], dayOfMonth: 31, time: '08:00' }, nextRunAt: +new Date(2027, 0, 31, 8) })
    expect(plansForDay(day(28), [month], +day(15), false)).toMatchObject([{ first: +day(28, 8), count: 1 }])
  })
})
