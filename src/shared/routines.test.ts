import { describe, expect, it } from 'vitest'
import type { RoutineSchedule } from './domain'
import { describeSchedule, EVERY_MONTH, nextRunAfter, normalizeSchedule } from './routines'

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime()

describe('routine schedules', () => {
  it('validates and cleans schedules', () => {
    expect(normalizeSchedule({ kind: 'daily', time: '8:05', days: [5, 1, 1] })).toEqual({ kind: 'daily', time: '08:05', days: [1, 5] })
    expect(() => normalizeSchedule({ kind: 'daily', time: '25:00', days: [1] })).toThrow('24-hour')
    expect(() => normalizeSchedule({ kind: 'daily', time: '08:00', days: [] })).toThrow('at least one day')
    expect(() => normalizeSchedule({ kind: 'interval', everyMinutes: 1 })).toThrow('every 5 minutes')
    expect(normalizeSchedule({ kind: 'interval', everyMinutes: 59.6 })).toEqual({ kind: 'interval', everyMinutes: 60 })
  })

  it('finds the next weekday time', () => {
    const weekdays8: RoutineSchedule = { kind: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] }
    // Friday 2026-10-16 09:00 -> Monday 08:00.
    expect(nextRunAfter(weekdays8, at(2026, 10, 16, 9))).toBe(at(2026, 10, 19, 8))
    // Monday 07:59 -> the same morning.
    expect(nextRunAfter(weekdays8, at(2026, 10, 19, 7, 59))).toBe(at(2026, 10, 19, 8))
    // Exactly 08:00 counts as done: strictly after.
    expect(nextRunAfter(weekdays8, at(2026, 10, 19, 8))).toBe(at(2026, 10, 20, 8))
  })

  it('normalizes monthly clock times and selected months without changing the input', () => {
    const schedule: RoutineSchedule = { kind: 'monthly', time: ' 8:05 ', dayOfMonth: 31, months: [10, 1, 4, 1, 7] }
    expect(normalizeSchedule(schedule)).toEqual({ kind: 'monthly', time: '08:05', dayOfMonth: 31, months: [1, 4, 7, 10] })
    expect(schedule.months).toEqual([10, 1, 4, 1, 7])
  })

  it.each([0, 32, 1.5, NaN, Infinity, '1', null, undefined])('rejects an invalid monthly date %j', dayOfMonth => {
    expect(() => normalizeSchedule({ kind: 'monthly', time: '08:00', dayOfMonth, months: [1] } as RoutineSchedule)).toThrow('day of the month')
  })

  it.each([[], [0], [13], [1, 1.5], [1, '2'], [NaN], [1, null], null, undefined, '1'].map(months => [months]))('rejects invalid monthly selections %j', months => {
    expect(() => normalizeSchedule({ kind: 'monthly', time: '08:00', dayOfMonth: 1, months } as RoutineSchedule)).toThrow(/month/)
  })

  it.each(['24:00', '08:60', '', null, 800])('rejects an invalid monthly clock %j', time => {
    expect(() => normalizeSchedule({ kind: 'monthly', time, dayOfMonth: 1, months: [1] } as RoutineSchedule)).toThrow('24-hour')
  })

  it('finds a monthly date strictly after now and rolls into the next year', () => {
    const monthly: RoutineSchedule = { kind: 'monthly', time: '10:00', dayOfMonth: 1, months: EVERY_MONTH }
    expect(nextRunAfter(monthly, at(2026, 12, 1, 9, 59))).toBe(at(2026, 12, 1, 10))
    expect(nextRunAfter(monthly, at(2026, 12, 1, 10))).toBe(at(2027, 1, 1, 10))
    expect(nextRunAfter(monthly, at(2026, 12, 31, 23, 59))).toBe(at(2027, 1, 1, 10))
  })

  it('uses selected months for quarters and sparse annual schedules', () => {
    const quarterly: RoutineSchedule = { kind: 'monthly', time: '09:00', dayOfMonth: 15, months: [2, 5, 8, 11] }
    expect(nextRunAfter(quarterly, at(2026, 11, 15, 9))).toBe(at(2027, 2, 15, 9))
    expect(nextRunAfter(quarterly, at(2027, 2, 16), at(2026, 11, 15, 9))).toBe(at(2027, 5, 15, 9))
    expect(nextRunAfter({ ...quarterly, months: [2] }, at(2027, 2, 15, 9))).toBe(at(2028, 2, 15, 9))
  })

  it.each([29, 30, 31])('clamps day %i in February without drifting the next month', dayOfMonth => {
    const monthly: RoutineSchedule = { kind: 'monthly', time: '08:00', dayOfMonth, months: EVERY_MONTH }
    const february = nextRunAfter(monthly, at(2027, 2, 1))!
    expect(february).toBe(at(2027, 2, 28, 8))
    expect(nextRunAfter(monthly, february)).toBe(at(2027, 3, dayOfMonth, 8))
    expect(nextRunAfter(monthly, at(2028, 2, 1))).toBe(at(2028, 2, 29, 8))
    expect(nextRunAfter(monthly, at(2100, 2, 1))).toBe(at(2100, 2, 28, 8))
  })

  it('clamps day 31 to April 30 without crossing a selected month', () => {
    const monthly: RoutineSchedule = { kind: 'monthly', time: '12:00', dayOfMonth: 31, months: [4, 10] }
    expect(nextRunAfter(monthly, at(2026, 4, 1))).toBe(at(2026, 4, 30, 12))
    expect(nextRunAfter(monthly, at(2026, 4, 30, 12))).toBe(at(2026, 10, 31, 12))
  })

  it('keeps local times across DST and executes a repeated local hour only once', () => {
    const previousZone = process.env.TZ
    process.env.TZ = 'America/New_York'
    try {
      // 02:30 does not exist on March 8: Date advances it by the one-hour gap.
      const spring: RoutineSchedule = { kind: 'monthly', time: '02:30', dayOfMonth: 8, months: EVERY_MONTH }
      expect(nextRunAfter(spring, at(2026, 3, 1))).toBe(Date.parse('2026-03-08T03:30:00-04:00'))
      expect(nextRunAfter(spring, at(2026, 3, 8, 3, 30))).toBe(Date.parse('2026-04-08T02:30:00-04:00'))
      // November 1 has two 01:30 instants. Use the first; never replay the second.
      const fall: RoutineSchedule = { kind: 'monthly', time: '01:30', dayOfMonth: 1, months: EVERY_MONTH }
      const first = Date.parse('2026-11-01T01:30:00-04:00')
      expect(nextRunAfter(fall, at(2026, 11, 1))).toBe(first)
      expect(nextRunAfter(fall, first)).toBe(Date.parse('2026-12-01T01:30:00-05:00'))
      expect(nextRunAfter(fall, Date.parse('2026-11-01T01:15:00-05:00'))).toBe(Date.parse('2026-12-01T01:30:00-05:00'))
    } finally {
      if (previousZone === undefined) delete process.env.TZ
      else process.env.TZ = previousZone
    }
  })

  it('keeps intervals on their grid', () => {
    const hourly: RoutineSchedule = { kind: 'interval', everyMinutes: 60 }
    const anchor = at(2026, 10, 19, 10)
    expect(nextRunAfter(hourly, at(2026, 10, 19, 9, 30))).toBe(at(2026, 10, 19, 10, 30))
    // A run that started late does not shift the grid.
    expect(nextRunAfter(hourly, at(2026, 10, 19, 10, 7), anchor)).toBe(at(2026, 10, 19, 11))
    // After a long gap, the next slot on the grid.
    expect(nextRunAfter(hourly, at(2026, 10, 19, 14, 59), anchor)).toBe(at(2026, 10, 19, 15))
    expect(nextRunAfter({ kind: 'manual' }, anchor)).toBeUndefined()
  })

  it('describes schedules in plain words', () => {
    expect(describeSchedule({ kind: 'daily', time: '08:00', days: [1, 2, 3, 4, 5] })).toBe('Weekdays at 08:00')
    expect(describeSchedule({ kind: 'daily', time: '18:30', days: [0, 1, 2, 3, 4, 5, 6] })).toBe('Every day at 18:30')
    expect(describeSchedule({ kind: 'daily', time: '09:00', days: [1, 3] })).toBe('Mon, Wed at 09:00')
    expect(describeSchedule({ kind: 'interval', everyMinutes: 120 })).toBe('Every 2 hours')
    expect(describeSchedule({ kind: 'interval', everyMinutes: 45 })).toBe('Every 45 minutes')
    expect(describeSchedule({ kind: 'manual' })).toBe('Only when started')
    expect(describeSchedule({ kind: 'monthly', time: '10:00', dayOfMonth: 1, months: EVERY_MONTH })).toBe('Every month on day 1 at 10:00')
    expect(describeSchedule({ kind: 'monthly', time: '09:00', dayOfMonth: 15, months: [10, 1, 7, 4] })).toBe('Jan, Apr, Jul, Oct on day 15 at 09:00')
    expect(describeSchedule({ kind: 'monthly', time: '08:00', dayOfMonth: 31, months: EVERY_MONTH })).toBe('Every month on day 31 (last day in shorter months) at 08:00')
  })
})
