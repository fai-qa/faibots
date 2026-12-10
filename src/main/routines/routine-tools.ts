// Tools that let a bot manage its own routines from the chat ("every weekday at 8, brief me").
// Creating and deleting ask first by default: a routine spends model turns while nobody watches.
// A bot only sees and changes its own routines.

import { z } from 'zod'
import { MIN_ROUTINE_INTERVAL_MINUTES, type Routine, type RoutineSchedule } from '@shared/domain'
import { describeSchedule, EVERY_DAY, EVERY_MONTH, normalizeSchedule, onceAt } from '@shared/routines'
import type { RoutineService } from '../contracts'
import { defineTool, errorResult, textResult, type PlatformToolDefinition } from '../tools/define'

const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

const scheduleSchema = z
  .object({
    every_minutes: z
      .number()
      .int()
      .min(MIN_ROUTINE_INTERVAL_MINUTES)
      .optional()
      .describe(`Run every N minutes (at least ${MIN_ROUTINE_INTERVAL_MINUTES}). 60 = hourly.`),
    at: z.string().optional().describe('Run at this local time, 24-hour HH:MM, e.g. "08:00".'),
    once_on: z.string().optional().describe('Run once on this local calendar date, YYYY-MM-DD. Requires at and excludes recurring options.'),
    days: z
      .array(z.enum(DAY_NAMES))
      .optional()
      .describe('With "at": the days to run on. Leave out for every day. Weekdays = mon..fri.'),
    day_of_month: z.number().int().min(1).max(31).optional()
      .describe('With "at": run on this calendar date. Dates 29–31 use the last day of shorter months. Do not combine with days or every_minutes.'),
    months: z.array(z.number().int().min(1).max(12)).min(1).max(12).optional()
      .describe('With day_of_month: selected months, 1 = January through 12 = December. Leave out for every month. For quarterly runs, use the four months the user chose.')
  })
  .describe('Give every_minutes, at with optional weekdays, or at with day_of_month and optional months. Leave schedule fields out for a routine that only runs when started.')

type ScheduleInput = z.infer<typeof scheduleSchema>

export function toSchedule(input: ScheduleInput): RoutineSchedule {
  if (input.once_on !== undefined) {
    if (!input.at || input.every_minutes !== undefined || input.days || input.months || input.day_of_month !== undefined) throw new Error('A one-time routine needs only once_on and at.')
    return {kind:'once',at:onceAt(input.once_on,input.at)}
  }
  if (input.day_of_month !== undefined || input.months !== undefined) {
    if (input.day_of_month === undefined || input.at === undefined) throw new Error('Monthly routines need day_of_month and at.')
    if (input.every_minutes !== undefined || input.days !== undefined) throw new Error('Monthly routines cannot also use every_minutes or weekday days.')
    return normalizeSchedule({ kind: 'monthly', time: input.at, dayOfMonth: input.day_of_month, months: input.months ?? EVERY_MONTH })
  }
  if (input.every_minutes !== undefined && input.at !== undefined) throw new Error('Give either every_minutes or at, not both.')
  if (input.every_minutes !== undefined) return { kind: 'interval', everyMinutes: input.every_minutes }
  if (input.at !== undefined) {
    const days = input.days?.length ? input.days.map((d) => DAY_NAMES.indexOf(d)) : EVERY_DAY
    return { kind: 'daily', time: input.at, days }
  }
  return { kind: 'manual' }
}

function line(r: Routine): string {
  const next = r.enabled && r.nextRunAt ? `, next ${new Date(r.nextRunAt).toLocaleString()}` : r.enabled ? '' : ', paused'
  const webhook = r.enabled && r.webhookEnabled && r.hasWebhookToken ? ', webhook configured' : ''
  return `- ${r.name} (id ${r.id}): ${describeSchedule(r.schedule)}${next}${webhook}. Task: ${r.prompt.replace(/\s+/g, ' ').slice(0, 200)}`
}

export function routineTools(routines: Pick<RoutineService, 'list' | 'save' | 'delete'>): PlatformToolDefinition[] {
  const createRoutine = defineTool({
    name: 'create_routine',
    description:
      'Schedule a task once on a chosen local date, or repeatedly for a daily brief, interval check, weekly report or monthly review. ' +
      'Each run posts the task in your chat with the user and you answer it with your tools. Write the task so it ' +
      'stands on its own: on a run you only see your chat history, memory and skills. The user approves new routines.',
    schema: z.object({
      name: z.string().min(1).max(80).describe('Short name, e.g. "Morning brief"'),
      task: z.string().min(1).max(8000).describe('What to do on every run, complete and self-contained'),
      schedule: scheduleSchema
    }),
    source: 'faibots',
    defaultPermission: 'ask',
    activityLabel: 'Scheduling a routine',
    summarize: (input) => {
      let when = 'only when started'
      try {
        when = describeSchedule(toSchedule(input.schedule))
      } catch {
        // The execute step reports the problem.
      }
      return `Create the routine “${input.name}” (${when}): ${input.task.slice(0, 300)}`
    },
    async execute(input, ctx) {
      try {
        const routine = routines.save({ botId: ctx.bot.id, name: input.name, prompt: input.task, schedule: toSchedule(input.schedule) }, 'bot')
        const next = routine.nextRunAt ? ` The first run is ${new Date(routine.nextRunAt).toLocaleString()}.` : ''
        return textResult(`Created the routine “${routine.name}”: ${describeSchedule(routine.schedule)}.${next} The user can change or pause it in your Routines tab.`)
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : String(err))
      }
    }
  })

  const listRoutines = defineTool({
    name: 'list_routines',
    description: 'List your routines: their schedule, next run and task.',
    schema: z.object({}),
    source: 'faibots',
    defaultPermission: 'always',
    activityLabel: 'Checking routines',
    async execute(_input, ctx) {
      const mine = routines.list(ctx.bot.id)
      return textResult(mine.length === 0 ? 'You have no routines.' : `Your routines:\n${mine.map(line).join('\n')}`)
    }
  })

  const deleteRoutine = defineTool({
    name: 'delete_routine',
    description: 'Delete one of your routines by its id (see list_routines). Its run history goes with it.',
    schema: z.object({ id: z.string().min(1).describe('The routine id') }),
    source: 'faibots',
    defaultPermission: 'ask',
    activityLabel: 'Deleting a routine',
    summarize: (input, ctx) => {
      const r = routines.list(ctx.bot.id).find((x) => x.id === input.id)
      return r ? `Delete the routine “${r.name}” (${describeSchedule(r.schedule)})` : `Delete routine ${input.id}`
    },
    async execute(input, ctx) {
      const r = routines.list(ctx.bot.id).find((x) => x.id === input.id)
      if (!r) return errorResult('You have no routine with that id. Use list_routines to see them.')
      routines.delete(r.id)
      return textResult(`Deleted the routine “${r.name}”.`)
    }
  })

  return [createRoutine, listRoutines, deleteRoutine]
}
