import { Archive, ArchiveRestore, Pause, Play } from 'lucide-react'
import type { Bot } from '@shared/domain'
import { updateBot } from '../../store/actions'
import { useData } from '../../store/data'
import { confirmDialog, toast } from '../../store/ui'
import { Button } from '../ui/Button'
import type { MenuItem } from '../ui/Popover'

type Availability = NonNullable<Bot['availability']>

export async function confirmBotAvailability(bot: Bot, next: Availability): Promise<void> {
  if (bot.isPrimary || (bot.availability ?? 'active') === next) return
  const action = next === 'paused' ? 'Pause' : next === 'archived' ? 'Archive' : bot.availability === 'archived' ? 'Restore' : 'Resume'
  const body = next === 'active'
    ? `@${bot.handle} can start new work again, including enabled routines and requests from other bots.${bot.hidden ? ' It will stay in Hidden Bots.' : ''}`
    : next === 'archived'
      ? `@${bot.handle} moves to Archived bots. You can still read its chats and restore it later. No new runs can start, including routines. Work already sent may finish.`
      : `@${bot.handle} keeps its chats and sidebar position. No new runs can start, including routines and requests from other bots. Work already sent may finish. You can resume it anytime.`
  const confirmed = await confirmDialog({ title: `${action} ${bot.name}?`, body, confirmLabel: `${action} bot` })
  if (!confirmed) return
  const current = useData.getState().botMap.get(bot.id)
  if (!current || current.isPrimary || current.handle !== bot.handle || current.name !== bot.name ||
      current.hidden !== bot.hidden || current.availability !== bot.availability || current.updatedAt !== bot.updatedAt) {
    toast('The bot changed. Review its current profile before trying again.', 'error')
    return
  }
  await updateBot(bot.id, { availability: next })
}

export function botAvailabilityActions(bot: Bot): MenuItem[] {
  if (bot.isPrimary) return []
  if (bot.availability === 'archived') return [
    { label: 'Restore bot', icon: ArchiveRestore, onSelect: () => void confirmBotAvailability(bot, 'active') }
  ]
  const paused = bot.availability === 'paused'
  return [
    { label: paused ? 'Resume bot' : 'Pause bot', icon: paused ? Play : Pause, onSelect: () => void confirmBotAvailability(bot, paused ? 'active' : 'paused') },
    { label: 'Archive bot', icon: Archive, onSelect: () => void confirmBotAvailability(bot, 'archived') }
  ]
}

export function BotAvailability({ bot }: { bot: Bot }) {
  if (bot.isPrimary) return null
  const state = bot.availability === 'archived' ? 'Archived' : bot.availability === 'paused' ? 'Paused' : 'Active'
  return (
    <section aria-label="Bot availability" className="space-y-2 border-t border-line-soft pt-3">
      <p role="status" className="text-[12.5px] text-fg-2">
        <strong className="font-medium text-fg">{state}</strong>
        {state === 'Active' ? ' · Hiding this bot only changes the sidebar.' : ' · Chat history is available. New runs are blocked.'}
      </p>
      <div className="flex flex-wrap gap-2">
        {botAvailabilityActions(bot).map(action => (
          <Button key={action.label} size="sm" icon={action.icon} onClick={action.onSelect}>{action.label}</Button>
        ))}
      </div>
    </section>
  )
}
