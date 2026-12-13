import { ArrowLeft, AtSign, ClipboardCheck, MessageCircle, Settings2, UserPlus, Users } from 'lucide-react'
import { botInactive } from '@shared/bot-availability'
import { MAX_GROUP_BOTS, type Bot } from '@shared/domain'
import { EVERYONE_HANDLES } from '@shared/mentions'
import { MAX_SPECIALISTS, type DirectoryItem } from '@shared/team'
import { findPeople, specialists, type BotChoice, type ChatDraft } from '../../lib/composer-draft'
import { BotAvatar } from '../avatar/BotAvatar'
import type { Suggestion } from './ComposerMenu'

export function peopleMenu(input: {
  query: string
  current?: Bot
  members: Bot[]
  bots: Bot[]
  recent: Map<string, number>
  directory: Map<string, DirectoryItem>
  group: boolean
  canInvite: boolean
  draft: ChatDraft
  coordinator?: Bot
  open: (bot?: Bot) => void
  pick: (role: BotChoice['role'], bot?: Bot) => void
  invite: (bot: Bot) => void
  setup: (bot: Bot) => void
}): Suggestion[] {
  const { query, current, bots, members, group, directory, open, pick } = input
  const items: Suggestion[] = []
  if (!current) {
    if (group && EVERYONE_HANDLES.some(name => name.startsWith(query.toLowerCase()))) items.push({
      id: 'broadcast', icon: <Users size={18}/>, title: '@everyone', badge: 'In this group',
      detail: 'Ask all active members to reply', choose: () => pick('mention')
    })
    for (const { bot, here } of findPeople(query, bots, directory, members, input.recent)) {
      const info = directory.get(bot.id)
      const badge = botInactive(bot) ? 'Paused' : info?.issue ? 'Setup needed' :
        here ? 'In this chat' : info?.remaining === 0 ? 'Daily limit' : bot.hidden ? 'Hidden in sidebar' : 'Other bot'
      const detail = [bot.label, bot.description, info?.skills.join(', ')].filter(Boolean).join(' · ')
      items.push({
        id: bot.id, icon: <BotAvatar bot={bot} size={28}/>, title: `${bot.name} · @${bot.handle}`, badge,
        detail: detail || info?.route || 'Choose how to involve this bot',
        next: true, choose: () => open(bot)
      })
    }
    return items
  }
  const bot = current
  const member = members.some(b => b.id === bot.id)
  const info = directory.get(bot.id)
  const lead = input.coordinator
  const access = lead && directory.get(lead.id)
  const selected = specialists(input.draft)
  const blocked = info?.issue ?? (!info ? 'Checking setup…' : info.remaining === 0 ? 'Daily limit reached' :
    !lead || !access ? 'Choose a coordinator in this chat first.' : access.issue ? 'Set up the coordinator’s model first.' :
      access.ask === 'never' ? 'Asking other bots is off in the coordinator’s permissions.' :
        selected.some(job => job.botId === bot.id) ? 'Already selected for this message.' :
          selected.length >= MAX_SPECIALISTS ? 'Remove a specialist before adding another.' : undefined)
  if (member && group && !botInactive(bot) && !EVERYONE_HANDLES.some(word => word === bot.handle)) items.push({
    id: 'mention', title: 'Address in group', detail: 'Ask this member to reply in the group', icon: <AtSign size={17}/>,
    choose: () => pick('mention', bot)
  })
  items.push({ id: 'reference', title: 'Reference only', detail: group ? 'Use the name as text. Normal group replies still apply.' : 'Use the name without contacting another bot',
    icon: <AtSign size={17}/>, choose: () => pick('reference', bot) })
  if (bot.id !== lead?.id) {
    items.push({ id: 'ask', title: 'Ask once', detail: 'Review a question and choose which files to share',
      icon: <MessageCircle size={17}/>, unavailable: blocked, choose: () => pick('ask', bot) })
    items.push({ id: 'assign', title: 'Assign a task', detail: 'Specify a deliverable and get the result in this chat',
      icon: <ClipboardCheck size={17}/>, unavailable: blocked ?? (!lead?.isPrimary ? 'Assign tasks from a chat led by fai.' :
        access?.assign === 'never' ? 'Assignments are off in fai’s permissions.' : undefined), choose: () => pick('assign', bot) })
  }
  if (group && !member && input.canInvite) items.push({
    id: 'invite', title: 'Invite to group…', icon: <UserPlus size={17}/>,
    detail: 'Review ongoing membership and access to this group’s history',
    unavailable: !info ? 'Checking setup…' : info.issue ?? (members.length >= MAX_GROUP_BOTS ? 'This group is full.' : undefined),
    choose: () => input.invite(bot)
  })
  if (botInactive(bot) || info?.issue || info?.remaining === 0) items.push({
    id: 'setup', title: 'Open bot profile', detail: 'Review the model, availability and permissions', icon: <Settings2 size={17}/>,
    choose: () => input.setup(bot)
  })
  items.push({ id: 'back', title: 'Back to bots', icon: <ArrowLeft size={16}/>, detail: 'Choose a different bot', choose: () => open() })
  return items
}
