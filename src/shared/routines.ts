// Routine schedules: validation, the next run time and a plain-words description.
// Pure functions shared by the main process (scheduler) and the renderer (editor, list).
// Times are local wall-clock times, so "08:00" stays 08:00 across daylight-saving changes.

import { MIN_ROUTINE_INTERVAL_MINUTES, type RoutineSchedule, type Routine } from './domain'

export const WEEKDAYS = [1, 2, 3, 4, 5]
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]
export const EVERY_MONTH = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/
/** A week in minutes: the longest interval that still makes sense as "every N minutes". */
const MAX_INTERVAL_MINUTES = 7 * 24 * 60

export function localDateKey(d: Date): string {
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
export function onceAt(date: string, time: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d\d:\d\d$/.test(time)) throw new Error('Choose a date and a local time.')
  const d = new Date(date + 'T' + time + ':00')
  if (!Number.isFinite(+d) || localDateKey(d) !== date || d.getHours() !== Number(time.slice(0,2)) || d.getMinutes() !== Number(time.slice(3))) throw new Error('This local date or time does not exist.')
  return +d
}

/** A calendar cell can start a one-time routine until its last selectable minute. */
export function canScheduleOn(day: Date, now: number): boolean {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59).getTime() > now
}

/** A finished routine may still be renamed, annotated or switched off. */
export function onceScheduleIssue(schedule: RoutineSchedule, enabled: boolean, previous: Pick<Routine, 'schedule' | 'enabled'> | undefined, now: number): string | undefined {
  if (schedule.kind !== 'once' || schedule.at > now) return
  const sameInstant = previous?.schedule.kind === 'once' && previous.schedule.at === schedule.at
  if (!sameInstant || (enabled && !previous?.enabled)) return 'Choose a future date and time.'
}

export function parseTime(time: string): { hours: number; minutes: number } | undefined {
  const m = TIME.exec(time.trim())
  return m ? { hours: Number(m[1]), minutes: Number(m[2]) } : undefined
}

/** Throws a message fit for the user when the schedule cannot run. Returns a cleaned copy. */
export function normalizeSchedule(schedule: RoutineSchedule): RoutineSchedule {
  switch (schedule?.kind) {
    case 'once':
      if (!Number.isSafeInteger(schedule.at) || !Number.isFinite(new Date(schedule.at).getTime())) throw new Error('Choose a valid date and time.')
      return { kind: 'once', at: schedule.at }
    case 'manual':
      return { kind: 'manual' }
    case 'interval': {
      const every = Math.round(Number(schedule.everyMinutes))
      if (!Number.isFinite(every) || every < MIN_ROUTINE_INTERVAL_MINUTES) {
        throw new Error(`Routines run at most every ${MIN_ROUTINE_INTERVAL_MINUTES} minutes.`)
      }
      if (every > MAX_INTERVAL_MINUTES) throw new Error('Pick an interval of a week or less, or use a daily time.')
      return { kind: 'interval', everyMinutes: every }
    }
    case 'daily': {
      const t = parseTime(schedule.time ?? '')
      if (!t) throw new Error('Use a time like 08:00 (24-hour clock).')
      const days = [...new Set((schedule.days ?? []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort()
      if (days.length === 0) throw new Error('Pick at least one day.')
      return { kind: 'daily', time: `${String(t.hours).padStart(2, '0')}:${String(t.minutes).padStart(2, '0')}`, days }
    }
    case 'monthly': {
      const t = typeof schedule.time === 'string' ? parseTime(schedule.time) : undefined
      if (!t) throw new Error('Use a time like 08:00 (24-hour clock).')
      if (!Number.isInteger(schedule.dayOfMonth) || schedule.dayOfMonth < 1 || schedule.dayOfMonth > 31) {
        throw new Error('Pick a day of the month from 1 to 31.')
      }
      if (!Array.isArray(schedule.months) || schedule.months.length === 0) throw new Error('Pick at least one month.')
      if (schedule.months.some((month) => !Number.isInteger(month) || month < 1 || month > 12)) {
        throw new Error('Pick months from 1 (January) to 12 (December).')
      }
      const months = [...new Set(schedule.months)].sort((a, b) => a - b)
      return { kind: 'monthly', time: `${String(t.hours).padStart(2, '0')}:${String(t.minutes).padStart(2, '0')}`, dayOfMonth: schedule.dayOfMonth, months }
    }
    default:
      throw new Error('Unknown schedule.')
  }
}

/**
 * The first planned run strictly after `after` (epoch ms). For intervals, `anchor` is the previous
 * planned run: runs stay on its grid instead of drifting by however late a run started.
 */
export function nextRunAfter(schedule: RoutineSchedule, after: number, anchor?: number): number | undefined {
  if (schedule.kind === 'once') return schedule.at > after ? schedule.at : undefined
  if (schedule.kind === 'manual') return undefined
  if (schedule.kind === 'interval') {
    const step = schedule.everyMinutes * 60_000
    if (anchor === undefined || anchor > after + step) return after + step
    if (anchor > after) return anchor
    return anchor + Math.floor((after - anchor) / step + 1) * step
  }
  const t = parseTime(schedule.time)
  if (!t) return undefined
  const start = new Date(after)
  if (schedule.kind === 'monthly') {
    // Calendar dates stay on their local clock rather than adding a fixed number of days.
    // Date uses the earlier instant in a repeated DST hour and advances a missing time by
    // the gap, as for daily schedules. Strict-after prevents a second run in a repeated hour.
    for (let offset = 0; offset <= 12; offset++) {
      const month = new Date(start.getFullYear(), start.getMonth() + offset, 1)
      if (!schedule.months.includes(month.getMonth() + 1)) continue
      const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
      const candidate = new Date(month.getFullYear(), month.getMonth(), Math.min(schedule.dayOfMonth, lastDay), t.hours, t.minutes, 0, 0)
      if (candidate.getTime() > after) return candidate.getTime()
    }
    return undefined
  }
  if (schedule.days.length === 0) return undefined
  for (let offset = 0; offset <= 7; offset++) {
    const candidate = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset, t.hours, t.minutes, 0, 0)
    if (candidate.getTime() > after && schedule.days.includes(candidate.getDay())) return candidate.getTime()
  }
  return undefined
}

function sameDays(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((d, i) => d === b[i])
}

export function describeSchedule(schedule: RoutineSchedule): string {
  if (schedule.kind === 'once') return 'Once · ' + new Date(schedule.at).toLocaleString([], {dateStyle:'medium', timeStyle:'short'})
  if (schedule.kind === 'manual') return 'Only when started'
  if (schedule.kind === 'interval') {
    const m = schedule.everyMinutes
    if (m % 1440 === 0) return m === 1440 ? 'Every day' : `Every ${m / 1440} days`
    if (m % 60 === 0) return m === 60 ? 'Every hour' : `Every ${m / 60} hours`
    return `Every ${m} minutes`
  }
  if (schedule.kind === 'monthly') {
    const months = [...new Set(schedule.months)].sort((a, b) => a - b)
    const when = sameDays(months, EVERY_MONTH) ? 'Every month' : months.map((month) => MONTH_SHORT[month - 1]).join(', ')
    const shorter = schedule.dayOfMonth > 28 ? ' (last day in shorter months)' : ''
    return `${when} on day ${schedule.dayOfMonth}${shorter} at ${schedule.time}`
  }
  const days = [...schedule.days].sort()
  const when = sameDays(days, EVERY_DAY)
    ? 'Every day'
    : sameDays(days, WEEKDAYS)
      ? 'Weekdays'
      : sameDays(days, [0, 6])
        ? 'Weekends'
        : days.map((d) => DAY_SHORT[d]).join(', ')
  return `${when} at ${schedule.time}`
}
