// Group overview. The list is the default. The map is the affectUI graph, behind Show as map.
// Every line and every node comes from this conversation. Nothing is invented.

import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Bot, BotPhase, Conversation, Entry } from '@shared/domain'
import { findBotByRef } from '../../lib/bots'
import { approvalOutcome, approvalQuestion, plainApprovalSummary, visibleToolLabel } from '../../lib/tools'
import { useData } from '../../store/data'
import { BotAvatar } from '../avatar/BotAvatar'
import { AgentGraph, type GraphCall, type GraphNode, type GraphNodeStatus } from 'agent-graph-clean'
import { eventLineText } from './EventLine'

export interface OverviewLine {
  id: string
  who: string
  target: string
  text: string
  botId?: string
}

/** Stage height for a map pane. A short fixed stage leaves an empty band under the graph. */
export function mapStageHeight(paneHeight: number, barHeight: number): number {
  if (paneHeight <= 0) return 0
  return Math.max(280, Math.round(paneHeight - barHeight))
}

export interface OverviewGraph {
  nodes: GraphNode[]
  calls: GraphCall[]
  edges: [string, string][]
  botCount: number
}

function firstLine(text: string): string {
  const line = text.split('\n').map((part) => part.trim()).find(Boolean) ?? ''
  return line.length > 80 ? `${line.slice(0, 77).trimEnd()}…` : line
}

/** The conversation in order. A system event is not someone speaking. Pass lines use the same words as the chat. */
export function overviewLines(entries: Entry[], bots: Map<string, Bot>, target: string): OverviewLine[] {
  const lines: OverviewLine[] = []
  for (const entry of entries) {
    if (entry.author.kind === 'system') continue
    const botId = entry.author.kind === 'bot' ? entry.author.botId : undefined
    const who = entry.author.kind === 'user' ? 'You' : bots.get(botId ?? '')?.name ?? 'A bot'
    const botName = botId ? bots.get(botId)?.name : undefined
    const line = (text: string, lineTarget = target): OverviewLine => ({ id: entry.id, who, target: lineTarget, text, botId })
    if (entry.kind === 'event' || (entry.kind === 'tool-call' && entry.toolCall?.toolName === 'pass_turn')) {
      const text = eventLineText(entry, botName)
      if (text.trim()) lines.push(line(text))
      continue
    }
    if (entry.kind === 'message' && entry.text.trim()) {
      lines.push(line(entry.text))
      continue
    }
    if (entry.kind === 'tool-call' && entry.toolCall && entry.toolCall.toolName !== 'pass_turn') {
      const call = entry.toolCall
      const asked = call.toolName === 'send_to_agent' && typeof (call.input as { message?: unknown } | undefined)?.message === 'string'
        ? (call.input as { message: string }).message.trim()
        : ''
      const peer = call.toolName === 'send_to_agent'
        ? findBotByRef((call.input as { to?: unknown } | undefined)?.to, [...bots.values()])
        : undefined
      lines.push(line(asked || visibleToolLabel(call.toolName, call.title), peer?.name ?? target))
      continue
    }
    if (entry.kind === 'approval' && entry.approval) {
      const approval = entry.approval
      if (approval.status === 'pending') {
        lines.push(line(approvalQuestion(botName ?? 'This bot', approval.toolName)))
      } else {
        const outcome = approvalOutcome(approval)
        if (!outcome.allowed) lines.push(line([outcome.label, plainApprovalSummary(approval.summary)].filter(Boolean).join(' · ')))
      }
    }
  }
  return lines
}

function liveStatus(phase: BotPhase | undefined): GraphNodeStatus {
  if (phase === 'thinking' || phase === 'typing' || phase === 'tool' || phase === 'reading') return 'working'
  if (phase === 'waiting') return 'waiting'
  return 'idle'
}

/** Bots in this conversation, plus You. Calls are the messages and exchanges that actually happened. */
export function overviewGraph(
  conv: Conversation,
  bots: Map<string, Bot>,
  entries: Entry[],
  phases: Map<string, BotPhase | undefined>
): OverviewGraph {
  const members = conv.botIds.flatMap((id) => {
    const bot = bots.get(id)
    return bot ? [bot] : []
  })
  const lead = members.find((bot) => bot.isPrimary) ?? members[0]
  const nodes: GraphNode[] = [
    { id: 'you', kind: 'user', name: 'You' },
    ...members.map((bot) => ({
      id: bot.id,
      kind: 'agent' as const,
      name: bot.name,
      detail: bot.label.trim() || undefined,
      lead: bot.id === lead?.id,
      status: liveStatus(phases.get(bot.id)),
      icon: <BotAvatar bot={bot} size={18} />
    }))
  ]
  const edges: [string, string][] = members.map((bot) => ['you', bot.id])
  const calls: GraphCall[] = []

  for (const entry of entries) {
    if (entry.kind === 'message' && entry.text.trim()) {
      if (entry.author.kind === 'user' && lead) {
        calls.push({ id: entry.id, from: 'you', to: lead.id, label: firstLine(entry.text), status: 'ok', at: entry.createdAt })
      } else if (entry.author.kind === 'bot') {
        calls.push({ id: entry.id, from: entry.author.botId, to: 'you', label: firstLine(entry.text), status: 'ok', at: entry.createdAt })
      }
    }
    const call = entry.toolCall
    if (call?.toolName !== 'send_to_agent' || entry.author.kind !== 'bot') continue
    const peer = findBotByRef((call.input as { to?: unknown } | undefined)?.to, [...bots.values()])
    if (!peer || !conv.botIds.includes(peer.id)) continue
    calls.push({
      id: call.callId || entry.id,
      from: entry.author.botId,
      to: peer.id,
      label: visibleToolLabel(call.toolName, call.title),
      status: call.status === 'error' ? 'error' : call.status === 'running' ? 'pending' : 'ok',
      at: entry.createdAt
    })
    edges.push([entry.author.botId, peer.id])
  }

  return { nodes, calls, edges, botCount: members.length }
}

function useMapStage(active: boolean, paneHeight?: number): { ref: RefObject<HTMLDivElement | null>; stage: number } {
  const ref = useRef<HTMLDivElement>(null)
  const [measured, setMeasured] = useState(0)
  useLayoutEffect(() => {
    if (!active || paneHeight !== undefined) return
    const el = ref.current
    if (!el) return
    const read = () => {
      const bar = el.querySelector('.ui-aggc__bar')
      const style = getComputedStyle(el)
      const pad = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0)
      const barHeight = (bar?.getBoundingClientRect().height || 36) + 16
      setMeasured(mapStageHeight(el.clientHeight - pad, barHeight))
    }
    read()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [active, paneHeight])
  const stage = paneHeight !== undefined ? mapStageHeight(paneHeight, 36) : measured
  return { ref, stage }
}

function LineAvatar({ line, bots, userInitial }: { line: OverviewLine; bots?: Map<string, Bot>; userInitial: string }) {
  const bot = line.botId ? bots?.get(line.botId) : undefined
  if (bot) {
    return (
      <span data-overview-avatar="" className="mt-0.5 shrink-0">
        <BotAvatar bot={bot} size={32} />
      </span>
    )
  }
  if (!line.botId) {
    return (
      <span data-overview-avatar="" className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-white text-[13px] font-semibold text-black" aria-hidden="true">
        {userInitial}
      </span>
    )
  }
  return <span data-overview-avatar="" className="mt-0.5 size-8 shrink-0 rounded-full bg-active" />
}

export function WhoSaidWhatView({
  title,
  lines,
  graph,
  bots,
  userInitial = 'Y',
  map = false,
  paneHeight,
  onMap,
  onBack
}: {
  title: string
  lines: OverviewLine[]
  graph: OverviewGraph
  bots?: Map<string, Bot>
  userInitial?: string
  map?: boolean
  /** Pane height in px. The live view measures this. A test can pass it. */
  paneHeight?: number
  onMap: (map: boolean) => void
  onBack: () => void
}) {
  const count = graph.botCount === 1 ? '1 bot' : `${graph.botCount} bots`
  const clock = graph.calls.reduce((latest, call) => Math.max(latest, call.at), 0)
  const mapStage = useMapStage(map, paneHeight)
  return (
    <section className="flex min-h-0 flex-1 flex-col bg-pane" aria-label="Who said what">
      <div className="flex items-center gap-3 border-b border-line-soft px-5 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold text-fg">Who said what</h2>
          <p className="text-[12px] text-fg-3">{map ? count : 'This conversation, in order.'}</p>
        </div>
        <button type="button" className="rounded-md px-2 py-1 text-[13px] text-fg-3 hover:bg-hover hover:text-fg" onClick={() => onMap(!map)}>
          {map ? 'Show as list' : 'Show as map'}
        </button>
        <button type="button" className="rounded-md px-2 py-1 text-[13px] font-medium text-fg-2 hover:bg-hover hover:text-fg" onClick={onBack}>
          Back to chat
        </button>
      </div>
      {map ? (
        <div ref={mapStage.ref} className="overview-map flex min-h-0 flex-1 flex-col px-5 pb-5 pt-4" data-stage-height={mapStage.stage > 0 ? mapStage.stage : undefined}>
          <AgentGraph
            title={title}
            nodes={graph.nodes}
            calls={graph.calls}
            edges={graph.edges}
            now={clock || undefined}
            height={mapStage.stage > 0 ? mapStage.stage : undefined}
            formatCost={() => ''}
            className="min-h-0 flex-1"
          />
        </div>
      ) : (
        <ol className="scroll-y min-h-0 flex-1 space-y-3 px-5 py-4">
          {lines.map((line) => (
            <li key={line.id} data-overview-line="" className="mx-auto w-full max-w-[680px] rounded-2xl border border-line-soft bg-sunken px-3.5 py-3">
              <div className="flex items-start gap-3">
                <LineAvatar line={line} bots={bots} userInitial={userInitial} />
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-fg">{`${line.who} → ${line.target}`}</p>
                  <p className="mt-1 whitespace-pre-wrap text-[13.5px] leading-5 text-fg-2">{line.text}</p>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

export function WhoSaidWhat({ conv, onBack }: { conv: Conversation; onBack: () => void }) {
  const bots = useData((state) => state.botMap)
  const entries = useData((state) => state.entries[conv.id]) ?? []
  const live = useData((state) => state.live)
  const [map, setMap] = useState(false)
  const phases = useMemo(() => {
    const next = new Map<string, BotPhase | undefined>()
    for (const id of conv.botIds) next.set(id, live[`${conv.id}:${id}`]?.phase)
    return next
  }, [conv.botIds, conv.id, live])
  const userName = useData((state) => state.settings?.userName ?? '')
  const userInitial = (userName.trim().charAt(0) || 'Y').toUpperCase()
  const lines = useMemo(() => overviewLines(entries, bots, conv.title.trim() || 'Group'), [entries, bots, conv.title])
  const graph = useMemo(() => overviewGraph(conv, bots, entries, phases), [conv, bots, entries, phases])
  return <WhoSaidWhatView title={conv.title || 'Group'} lines={lines} graph={graph} bots={bots} userInitial={userInitial} map={map} onMap={setMap} onBack={onBack} />
}
