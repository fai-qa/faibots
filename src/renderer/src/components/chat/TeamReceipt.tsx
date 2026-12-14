import clsx from 'clsx'
import { ChevronDown, ChevronRight, MessagesSquare, Users } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { Entry, ToolCallInfo } from '@shared/domain'
import { requestCallId, type TeamReceipt as Receipt } from '@shared/team'
import { basename } from '../../lib/format'
import { liveKey, useData, type DisplayLiveState } from '../../store/data'

type Request = Receipt['requests'][number]

function requestCard(entries: Entry[], entry: Entry, coordinator: string, request: Request, index: number) {
  const callId = requestCallId(entry.id, index)
  const matches = entries.filter(e => e.conversationId === entry.conversationId && e.seq > entry.seq &&
    e.kind === 'tool-call' && e.author.kind === 'bot' && e.author.botId === coordinator && e.toolCall?.callId === callId)
  const card = matches.length === 1 ? matches[0] : undefined
  const call = card?.toolCall
  if (!call || call.toolName !== (request.mode === 'assign' ? 'assign_to_agent' : 'send_to_agent')) return
  const to = (call.input as { to?: unknown } | null)?.to
  if (to !== undefined && to !== request.botId) return
  return card
}

function requestStatus(call: ToolCallInfo | undefined, live?: DisplayLiveState) {
  switch (call?.status) {
    case 'done': return call.resultText?.trim() ? 'Answered' : 'Finished'
    case 'denied': return 'Denied'
    case 'cancelled': return 'Stopped'
    case 'running':
      if (live && !live.stale && live.phase === 'tool') return 'In progress'
      if (live && !live.stale && live.phase === 'waiting') return 'Waiting'
      return 'Unconfirmed'
    case 'error':
      // Both interrupted actions and ordinary errors have status "error".
      if (!call.resultText || /unknown|reconcil|uncertain|blocked|partial|interrupted/i.test(call.resultText)) return 'Unconfirmed'
      return 'Error'
    default: return 'No update'
  }
}

const guidance: Partial<Record<ReturnType<typeof requestStatus>, string>> = {
  'No update': 'No result is recorded here yet. Check progress before making another request.',
  Unconfirmed: 'Verify what happened before trying again. The specialist may have already acted.',
  Finished: 'The tool finished without a saved answer preview.',
  Denied: 'Review permissions before choosing a specialist again with @. Select any files again.',
  Stopped: 'Check for partial work before making another request.',
  Error: 'Check what ran first. If it is safe to try again, choose a specialist with @ and review the files.'
}

// Pair chats can include unrelated work. Open only the existing relay for this exact call.
function ExchangeLink({ anchor, handle }: { anchor: string; handle: string }) {
  const [visible, setVisible] = useState(false)
  const relay = () => {
    const button = document.getElementById('exchange-' + anchor)
    return button?.getClientRects?.().length ? button : undefined
  }
  // Exchange summaries load separately from the transcript entries.
  useLayoutEffect(() => { setVisible(!!relay()) })
  if (!visible) return null
  return (
    <button type="button" className="inline-flex min-h-7 items-center gap-1 font-medium text-accent-fg hover:underline"
      aria-label={`View exchange with @${handle}`} onClick={() => {
        const target = relay()
        if (!target) return setVisible(false)
        if (target.getAttribute('aria-expanded') === 'false') target.click()
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'center' })
      }}>
      <MessagesSquare size={14} aria-hidden="true" /> View exchange
    </button>
  )
}

export function TeamReceipt({ entry, team }: { entry: Entry; team: Receipt }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const details = useId()
  const entries = useData(s => s.entries[entry.conversationId]) ?? []
  const bots = useData(s => s.botMap)
  const conversations = useData(s => s.conversations)
  const coordinator = bots.get(team.coordinatorId)
  const live = useData(s => s.live[liveKey(entry.conversationId, team.coordinatorId)])
  useLayoutEffect(() => {
    if (!open || typeof requestAnimationFrame !== 'function') return
    // A transcript pinned to its end scrolls as the disclosure grows. Keep the
    // control and start of the newly opened details in view after that resize.
    const frame = requestAnimationFrame(() => button.current?.parentElement?.scrollIntoView?.({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [open])
  if (!team.requests.length) return null

  const rows = team.requests.map((request, i) => {
    const card = requestCard(entries, entry, team.coordinatorId, request, i)
    const call = card?.toolCall
    // A new turn by the same coordinator cannot establish that an old request is still running.
    const current = call?.status === 'running' && card && live && live.updatedAt >= card.createdAt && !entries.some(e =>
      e.seq > card.seq && e.author.kind === 'bot' && e.author.botId === team.coordinatorId &&
      (e.kind === 'message' || e.kind === 'tool-call'))
    const status = requestStatus(call, current ? live : undefined)
    return { request, card, call, status } as const
  })
  const counts = new Map<string, number>()
  for (const { status } of rows) counts.set(status, (counts.get(status) ?? 0) + 1)
  const summary = rows.length === 1 ? rows[0]!.status :
    [...counts].map(([label, count]) => `${count} ${label.toLowerCase()}`).join(' · ')
  const Chevron = open ? ChevronDown : ChevronRight

  return (
    <div className="mt-1 min-w-0 max-w-full text-[12px] text-fg-2" onKeyDown={event => {
      if (open && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        button.current?.focus()
      }
    }}>
      <button ref={button} type="button" aria-expanded={open} aria-controls={open ? details : undefined}
        onClick={() => setOpen(v => !v)}
        className="ml-auto flex min-h-8 max-w-full items-center gap-1.5 rounded-control px-2 text-left hover:bg-hover">
        <Users size={14} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span className="font-medium text-fg">{rows.length === 1 ? `Request to @${rows[0]!.request.handle}` : `${rows.length} specialists`}</span>
          <span aria-live="polite" aria-atomic="true"> · {summary}</span>
        </span>
        <Chevron size={14} className="shrink-0" aria-hidden="true" />
      </button>
      {open && (
        <section id={details} aria-label="Specialist requests" tabIndex={0}
          className="scroll-y max-h-[min(48vh,360px)] w-[min(100%,520px)] rounded-xl border border-line-soft bg-sunken px-3 py-2 text-left leading-5 [overflow-wrap:anywhere]">
          <p className="text-fg-3">Coordinator · <bdi>{coordinator ? `${coordinator.name} @${coordinator.handle}` : 'Unavailable'}</bdi></p>
          <ol className="divide-y divide-line-soft">
            {rows.map(({ request, card, call, status }, i) => {
              const bot = bots.get(request.botId)
              const recipient = bot ? `${bot.name} @${bot.handle}` : `Removed bot · @${request.handle}`
              const result = call?.resultText?.trim()
              const exchange = call?.exchangeConversationId && conversations.find(c => c.id === call.exchangeConversationId &&
                c.kind === 'exchange' && c.botIds.includes(team.coordinatorId) && c.botIds.includes(request.botId))
              return (
                <li key={requestCallId(entry.id, i)} className="space-y-1 py-2 last:pb-0">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <strong className="font-semibold text-fg"><bdi>{recipient}</bdi></strong>
                    {bot && bot.handle !== request.handle && <span>Requested as <bdi>@{request.handle}</bdi></span>}
                    <span>{request.mode === 'ask' ? 'Question' : 'Assignment'}</span>
                    <span className={clsx('ml-auto font-medium', status === 'Answered' ? 'text-fg' : guidance[status] && 'text-warn-fg')}>{status}</span>
                  </div>
                  <dl className="space-y-1">
                    <div><dt className="font-medium text-fg-3">Brief</dt><dd dir="auto" className="selectable whitespace-pre-wrap">{request.brief}</dd></div>
                    {request.deliverable && <div><dt className="font-medium text-fg-3">Deliverable</dt><dd dir="auto" className="selectable whitespace-pre-wrap">{request.deliverable}</dd></div>}
                    <div>
                      <dt className="inline font-medium text-fg-3">Approved files</dt>{' '}
                      <dd className="inline">{request.files.length ? request.files.map(index =>
                        entry.attachments[index]?.name ? basename(entry.attachments[index]!.name) : 'Unavailable file').join(', ') : 'None'}</dd>
                    </div>
                    {result && <div><dt className="font-medium text-fg-3">{status === 'Answered' ? 'Answer preview' : 'Recorded update'}</dt>
                      <dd dir="auto" className="selectable whitespace-pre-wrap">{result}</dd></div>}
                  </dl>
                  {guidance[status] && <p className="text-fg-2">{guidance[status]}</p>}
                  {bot && coordinator && exchange && card && <ExchangeLink anchor={card.id} handle={request.handle} />}
                </li>
              )
            })}
          </ol>
        </section>
      )}
    </div>
  )
}
