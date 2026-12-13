import type { Bot } from './domain'

/** Sidebar visibility has no bearing on whether a specialist may work. */
export function botInactive(bot: Pick<Bot, 'availability'>): boolean {
  return bot.availability === 'paused' || bot.availability === 'archived'
}

export function availabilityIssue(bot: Bot | undefined): string | undefined {
  if (!bot) return 'This bot was removed. Choose a different bot.'
  if (bot.availability === 'archived') return `${bot.name} is archived. Restore it in its profile before starting new work.`
  if (bot.availability === 'paused') return `${bot.name} is paused. Resume it in its profile before starting new work.`
}
