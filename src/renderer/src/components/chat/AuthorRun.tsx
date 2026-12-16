// Consecutive entries from one author: the name (in the bot's colour) at the start,
// the avatar in the left gutter next to the last entry.

import clsx from 'clsx'
import type { Author, Conversation, Entry } from '@shared/domain'
import { useData } from '../../store/data'
import { openBot } from '../../store/actions'
import { plainApprovalSummary } from '../../lib/tools'
import { formatTime } from '../../lib/format'
import { BotAvatar } from '../avatar/BotAvatar'
import { ApprovalCard } from './ApprovalCard'
import { UserQuestionCard } from './UserQuestionCard'
import { BotHoverCard } from './BotHoverCard'
import { ChatTrail, showAsTrail } from './ChatTrail'
import { MessageBubble } from './MessageBubble'
import { ToolCallRow } from './ToolCallRow'

function EntryView({ entry, conv, first, colored, hideReplyQuote }: {
  entry: Entry; conv: Conversation; first: boolean; colored?: string; hideReplyQuote?: boolean
}) {
  if (entry.meta?.userQuestion) return <UserQuestionCard entry={entry} />
  switch (entry.kind) {
    case 'tool-call':
      return <ToolCallRow entry={entry} />
    case 'approval':
      return <ApprovalCard entry={entry} conversationBotIds={conv.botIds} />
    default:
      return <MessageBubble entry={entry} conv={conv} first={first} colored={colored} hideReplyQuote={hideReplyQuote} />
  }
}

// The host may reorder object keys when preparing a request for review. Arrays
// remain ordered. If the input is too deeply nested, fall back to separate rows.
function sameInput(left: unknown, right: unknown, depth = 0): boolean {
  if (left === right) return true
  if (depth >= 64 || !left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, i) => sameInput(value, right[i], depth + 1))
  }
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) &&
    sameInput((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key], depth + 1))
}

/** Give each denied call its matching request title for display only. A missing,
 * expired or unrelated decision keeps its own row, including in longer trails. */
function combineDenials(entries: Entry[]): Entry[] {
  if (!entries.some(entry => entry.toolCall?.status === 'denied')) return entries
  const rows: Entry[] = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!
    const call = entry.toolCall
    const decision = entries[i + 1]
    const approval = decision?.approval
    if (call?.status === 'denied' && decision?.kind === 'approval' && approval?.status === 'resolved' &&
        approval.decision === 'deny' && approval.toolName === call.toolName && approval.summary.trim() &&
        sameInput(approval.input, call.input)) {
      // External engines can emit a batch of calls before any decisions arrive.
      // There is no shared call ID on an approval. Never guess between duplicates.
      const ambiguous = entries.some(other =>
        (other !== entry && other.toolCall?.toolName === call.toolName && sameInput(other.toolCall.input, call.input)) ||
        (other !== decision && other.approval?.toolName === call.toolName && sameInput(other.approval.input, call.input)))
      if (!ambiguous) {
        rows.push({ ...entry, toolCall: { ...call, title: plainApprovalSummary(approval.summary) } })
        i++
        continue
      }
    }
    rows.push(entry)
  }
  return rows
}

export function AuthorRun({ author, entries: original, conv, prompt, directReplies }: {
  author: Author; entries: Entry[]; conv: Conversation; prompt?: string; directReplies?: ReadonlySet<string>
}) {
  const entries = combineDenials(original)
  const bot = useData((s) => (author.kind === 'bot' ? s.botMap.get(author.botId) : undefined))
  const live = useData((s) => (author.kind === 'bot' ? s.live[`${conv.id}:${author.botId}`] : undefined))
  const botColorInChat = useData((s) => s.settings?.botColorInChat ?? false)
  const firstAt = entries[0]?.createdAt ?? 0

  if (author.kind === 'user') {
    const dmBot = conv.kind === 'dm' ? useData.getState().botMap.get(conv.botIds[0] ?? '') : undefined
    const colored = botColorInChat && dmBot ? `bot-${dmBot.avatar.color}` : undefined
    return (
      <div className="flex flex-col items-end gap-1 py-1.5 pl-12" aria-label="Your message">
        <span className="mr-1 text-2xs text-fg-4">{formatTime(firstAt)}</span>
        {entries.map((e, i) => (
          <EntryView key={e.id} entry={e} conv={conv} first={i === 0} colored={colored} />
        ))}
      </div>
    )
  }

  const name = bot?.name ?? 'Deleted bot'
  const pending = entries.filter((entry) => entry.approval?.status === 'pending')
  const asTrail = !!bot && (pending.length > 0 || showAsTrail(entries))
  const covered = new Set(
    asTrail
      ? entries.flatMap((entry) =>
          (entry.approval?.status === 'pending' || (entry.kind === 'tool-call' && entry.toolCall?.toolName !== 'pass_turn' && !entry.toolCall?.htmlPreview)) ? [entry.id] : []
        )
      : []
  )
  return (
    <div className={clsx('flex gap-2.5 py-1.5 pr-10', bot && `bot-${bot.avatar.color}`)} aria-label={`${name} message`}>
      <div className="flex w-8 shrink-0 flex-col justify-end pb-0.5">
        {bot ? (
          <BotHoverCard bot={bot}>
            <button type="button" onClick={() => void openBot(bot.id)} aria-label={`Open ${name}'s chat`} className="block rounded-[30%]">
              <BotAvatar bot={bot} size={32} state={bot.isPrimary || live?.stale ? undefined : live?.phase} />
            </button>
          </BotHoverCard>
        ) : (
          <span className="size-8 rounded-[30%] bg-active" />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <div className="flex items-baseline gap-2 pl-1">
          {bot ? (
            <BotHoverCard bot={bot}>
              <button type="button" onClick={() => void openBot(bot.id)} className="text-[13px] font-semibold text-bot-fg hover:underline">
                {name}
              </button>
            </BotHoverCard>
          ) : (
            <span className="text-[13px] font-semibold text-fg-3">{name}</span>
          )}
          {bot?.label && conv.kind !== 'dm' && <span className="truncate text-[12px] text-fg-3">{bot.label}</span>}
          <span className="text-2xs text-fg-4">{formatTime(firstAt)}</span>
        </div>
        {bot && asTrail && (
          <div className="trail-unit" data-trail-unit="">
            <ChatTrail bot={bot} entries={entries} title={prompt} activity={live?.activity} />
            {pending.map((entry) => (
              <div key={entry.id} className="trail-unit__approval" data-trail-approval="" data-approval={entry.approval?.approvalId}>
                <ApprovalCard entry={entry} conversationBotIds={conv.botIds} />
              </div>
            ))}
          </div>
        )}
        {entries.map((e, i) => {
          if (covered.has(e.id)) return null
          return (
            <div key={e.id} className="w-full">
              <EntryView entry={e} conv={conv} first={i === 0} hideReplyQuote={directReplies?.has(e.id)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
