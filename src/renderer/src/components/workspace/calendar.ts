import type { Routine } from '@shared/domain'
import { nextRunAfter } from '@shared/routines'

export interface PlannedDay { routine: Routine; first: number; count: number }

export type CalendarView = 'day' | 'week' | 'month'
export function calendarDates(month: Date, view: CalendarView = 'month'): Date[] {
  const year = month.getFullYear(), m = month.getMonth()
  if (view === 'day') return [new Date(year,m,month.getDate())]
  if (view === 'week') {
    const first = month.getDate() - (month.getDay()+6)%7
    return Array.from({length:7},(_,i)=>new Date(year,m,first+i))
  }
  const offset = (new Date(year, m, 1).getDay() + 6) % 7
  const count = Math.ceil((offset + new Date(year, m + 1, 0).getDate()) / 7) * 7
  return Array.from({ length: count }, (_, i) => new Date(year, m, 1 - offset + i))
}

/** Use the scheduler's persisted next tick as the earliest eligible time and interval anchor. */
export function plansForDay(day: Date, routines: Routine[], from: number, paused: boolean): PlannedDay[] {
  if (paused) return []
  const start = Math.max(from, day.getTime())
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime()
  if (start >= end) return []
  const planned: PlannedDay[] = []
  for (const routine of routines) {
    const { schedule, nextRunAt } = routine
    if (!routine.enabled || !nextRunAt || schedule.kind === 'manual') continue
    const first = nextRunAt >= start ? nextRunAt : nextRunAfter(schedule, start - 1, nextRunAt)
    if (first === undefined || first >= end) continue
    const count = schedule.kind === 'interval' ? 1 + Math.floor((end - 1 - first) / (schedule.everyMinutes * 60_000)) : 1
    planned.push({ routine, first, count })
  }
  return planned.sort((a, b) => a.first - b.first || a.routine.name.localeCompare(b.routine.name))
}
