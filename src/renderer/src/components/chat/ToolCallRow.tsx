// A bot's tool call as an affectUI Tool Call Card. send_to_agent stays a small exchange
// card when this entry is still in the transcript (a failed call). The inline relay
// replaces the ordinary "N messages with …" control.

import clsx from 'clsx'
import { useState } from 'react'
import { Ban, ChevronDown, CircleStop, CircleX, MessagesSquare } from 'lucide-react'
import type { Entry, ToolCallInfo } from '@shared/domain'
import { useData } from '../../store/data'
import { findBotByRef } from '../../lib/bots'
import { plainApprovalSummary, prettyJson, toolIcon, visibleToolLabel } from '../../lib/tools'
import { BotAvatar } from '../avatar/BotAvatar'
import { Spinner } from '../ui/Badge'
import { HtmlArtifactCard } from './HtmlArtifactCard'
import { CopyButton } from './Markdown'
import { ToolCallCard, type ToolCallStatus } from '../ui/tool-call-card-clean'

function cardOf(call: ToolCallInfo): { status: ToolCallStatus; summary: string; error?: string } {
  const label = visibleToolLabel(call.toolName, call.title)
  if (call.status === 'running') return { status: 'running', summary: label }
  if (call.status === 'done') return { status: 'success', summary: label }
  return { status: 'error', summary: label, error: call.resultText?.trim() || 'The tool call failed.' }
}

export function ToolCallRow({ entry, declinedRequest }: { entry: Entry; declinedRequest?: string }) {
  const call = entry.toolCall
  if (!call) return null
  if (call.htmlPreview && call.status === 'done') return <HtmlArtifactCard artifact={call.htmlPreview} />
  if (call.status === 'denied' || call.status === 'cancelled') {
    return <StoppedCall call={call} request={declinedRequest} />
  }
  if (call.toolName === 'send_to_agent') return <ExchangeCard entry={entry} call={call} />

  const Icon = toolIcon(call.toolName)
  const { status, summary, error } = cardOf(call)
  const elapsed = entry.updatedAt - entry.createdAt
  const label = visibleToolLabel(call.toolName, call.title)

  return (
    <div className="w-full max-w-[min(100%,620px)]">
      <ToolCallCard
        name={label}
        summary={summary}
        status={status}
        icon={<Icon size={16} strokeWidth={1.6} />}
        args={call.input}
        result={call.resultText}
        error={error}
        startedAt={call.status === 'running' ? entry.createdAt : undefined}
        duration={call.status === 'running' || !Number.isFinite(elapsed) || elapsed <= 0 ? undefined : elapsed}
      />
    </div>
  )
}

/** A decision or a stop isn't an execution error. Keep the request available on demand. */
function StoppedCall({ call, request }: { call: ToolCallInfo; request?: string }) {
  const [open, setOpen] = useState(false)
  const denied = call.status === 'denied'
  const Icon = denied ? Ban : CircleStop
  const title = request ? plainApprovalSummary(request) : visibleToolLabel(call.toolName, call.title)
  return <div className="w-full max-w-[min(100%,620px)] text-[12.5px] text-fg-2">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
      className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-hover">
      <Icon size={14} className="shrink-0" aria-hidden />
      <span role="status" className="font-medium">{denied ? 'Denied' : 'Stopped'}</span>
      <span dir="auto" className="min-w-0 flex-1 truncate text-fg-3" title={title}>{title}</span>
      <ChevronDown size={14} className={clsx('shrink-0', open && 'rotate-180')} aria-hidden />
    </button>
    {open && <div className="space-y-2 rounded-md bg-sunken p-3">
      {[['Request', prettyJson(call.input)], ['Result', call.resultText]].map(([label, text]) => text && (
        <div key={label}>
          <div className="flex items-center justify-between">{label}<CopyButton getText={() => text} label={'Copy ' + label} /></div>
          <pre className="selectable max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px]" dir="auto">{text}</pre>
        </div>
      ))}
    </div>}
  </div>
}

function ExchangeCard({ entry, call }: { entry: Entry; call: ToolCallInfo }) {
  const bots = useData((s) => s.bots)
  const author = entry.author
  const asker = author.kind === 'bot' ? bots.find((b) => b.id === author.botId) : undefined
  const input = (call.input ?? {}) as { to?: unknown; message?: unknown }
  const peer = findBotByRef(input.to, bots)
  const running = call.status === 'running'
  const name = peer?.name ?? (typeof input.to === 'string' && !input.to.startsWith('mcp__') ? input.to.replace(/^@/, '') : 'a bot')
  const title = running ? `Messaging ${name}` : `Messaged ${name}`
  return (
    <div
      className={clsx(
        'block w-full max-w-[min(100%,520px)] rounded-xl border border-line bg-pane px-3 py-2.5 text-left',
        peer && `bot-${peer.avatar.color}`
      )}
    >
      <div className="flex items-center gap-2">
        <span className="relative flex shrink-0">
          {asker && <BotAvatar bot={asker} size={20} />}
          {peer && <BotAvatar bot={peer} size={20} state={running ? 'thinking' : 'idle'} className="-ml-1.5" />}
          {!asker && !peer && <MessagesSquare size={16} className="text-fg-3" />}
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-fg">{title}</span>
        {running ? (
          <Spinner size={13} className="text-fg-3" />
        ) : call.status === 'error' ? (
          <span className="flex items-center gap-1 text-2xs text-danger-fg">
            <CircleX size={13} />
            Failed
          </span>
        ) : null}
      </div>
      {typeof input.message === 'string' && <p className="mt-1.5 line-clamp-2 text-[12.5px] text-fg-2">{input.message}</p>}
      {call.resultText && (
        <p className="mt-1.5 line-clamp-2 border-l-2 border-bot pl-2 text-[12.5px] text-fg-3">
          {peer && <span className="font-medium text-bot-fg">{peer.name}: </span>}
          {call.resultText}
        </p>
      )}
    </div>
  )
}
