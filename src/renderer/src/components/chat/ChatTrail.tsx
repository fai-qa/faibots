// The affectUI trail on a bot turn. Steps come from the turn's real tool calls and
// approvals. The file src/components/ui/agent-trail-clean.tsx is reused, not copied.

import type { Bot, Entry, ToolCallInfo } from '@shared/domain'
import { approvalQuestion, commandOf, visibleToolLabel } from '../../lib/tools'
import { BotAvatar } from '../avatar/BotAvatar'
import { AgentTrail, type TrailStep, type TrailStepState, type TrailSubstep } from '../ui/agent-trail-clean'

function stepState(call: ToolCallInfo): TrailStepState {
  switch (call.status) {
    case 'done':
      return 'done'
    case 'running':
      return 'running'
    case 'denied':
    case 'cancelled':
      return 'declined'
    default:
      return 'failed'
  }
}

function facts(call: ToolCallInfo): TrailSubstep[] {
  const input = call.input && typeof call.input === 'object' ? (call.input as Record<string, unknown>) : {}
  const subs: TrailSubstep[] = []
  const command = commandOf(call.input)
  if (command) subs.push({ id: `${call.callId}-command`, title: command })
  if (typeof input.path === 'string' && input.path.trim()) subs.push({ id: `${call.callId}-path`, title: input.path })
  if (call.toolName === 'send_to_agent' && typeof input.to === 'string' && input.to !== call.toolName && !input.to.startsWith('mcp__')) {
    subs.push({ id: `${call.callId}-to`, title: `To ${input.to.replace(/^@/, '')}` })
  }
  if (call.resultText?.trim()) subs.push({ id: `${call.callId}-result`, title: call.resultText.trim() })
  return subs
}

function runningWord(call: ToolCallInfo, activity?: string): string {
  const plain = visibleToolLabel(call.toolName, call.title)
  // The waiting badge already says "Needs you". A second phrase would sit on the same row.
  if (!activity || /needs your input/i.test(activity)) return plain
  if (activity.includes(call.toolName) || activity.includes('mcp__')) return plain
  return activity
}

function approvalState(approval: NonNullable<Entry['approval']>): TrailStepState {
  if (approval.status === 'pending') return 'waiting'
  if (approval.status === 'expired') return 'failed'
  if (approval.decision === 'deny' || approval.decision === 'never') return 'declined'
  return 'done'
}

/** A running call pairs with at most one pending approval, and only when they are the same request. */
function sameRequest(call: ToolCallInfo, approval: NonNullable<Entry['approval']>): boolean {
  if (approval.toolName !== call.toolName) return false
  const callCommand = commandOf(call.input)
  const approvalCommand = commandOf(approval.input)
  if (callCommand) return approvalCommand === callCommand
  return !approvalCommand
}

export interface ApprovalGate {
  id: string
  /** The tool calls that belong to this one question, then the approval. */
  entries: Entry[]
  approval: Entry
}

/**
 * One pending approval is one gate. A running call is attached to the one
 * approval that names the same command. An approval with no command is not
 * pulled onto a call that has one, and two approvals are not one row.
 */
export function approvalGates(entries: Entry[]): ApprovalGate[] {
  const pending = entries.filter((entry) => entry.approval?.status === 'pending' && entry.approval)
  if (pending.length === 0) return []
  const used = new Set<string>()
  const callByApproval = new Map<string, Entry>()
  for (const entry of entries) {
    const call = entry.toolCall
    if (!call || call.status !== 'running' || call.toolName === 'pass_turn') continue
    const match = pending.find((item) => item.approval && !used.has(item.approval.approvalId) && sameRequest(call, item.approval))
    if (!match?.approval) continue
    used.add(match.approval.approvalId)
    callByApproval.set(match.approval.approvalId, entry)
  }
  const doneTools = pending.length === 1
    ? entries.filter((entry) => entry.toolCall && entry.toolCall.toolName !== 'pass_turn' && entry.toolCall.status !== 'running')
    : []
  return pending.map((approval) => {
    const call = callByApproval.get(approval.approval!.approvalId)
    const trail = [...doneTools, ...(call ? [call] : []), approval]
    const seen = new Set<string>()
    return {
      id: approval.approval!.approvalId,
      entries: trail.filter((entry) => (seen.has(entry.id) ? false : (seen.add(entry.id), true))),
      approval
    }
  })
}

/**
 * Steps for one gate. Each tool call is one row, titled with its own plain
 * name. At most one pending approval becomes that row's gate.
 */
export function trailSteps(entries: Entry[], botName: string, activity?: string): TrailStep[] {
  const pending = entries.filter((entry) => entry.approval?.status === 'pending' && entry.approval)
  const used = new Set<string>()
  const steps: TrailStep[] = []

  for (const entry of entries) {
    const call = entry.toolCall
    if (!call || call.toolName === 'pass_turn') continue
    const match = call.status === 'running'
      ? pending.find((item) => item.approval && !used.has(item.approval.approvalId) && sameRequest(call, item.approval))
      : undefined
    if (match?.approval) used.add(match.approval.approvalId)
    const waiting = !!match
    const state = waiting ? 'waiting' : stepState(call)
    const elapsed = entry.updatedAt - entry.createdAt
    steps.push({
      id: call.callId || entry.id,
      title: visibleToolLabel(call.toolName, call.title),
      state,
      substeps: waiting ? [] : facts(call),
      ...(waiting ? { gate: true, ask: approvalQuestion(botName, call.toolName) } : {}),
      ...(state === 'done' && Number.isFinite(elapsed) && elapsed > 0 ? { duration: elapsed } : {}),
      ...(state === 'running' ? { startedAt: entry.createdAt, status: runningWord(call, activity) } : {})
    })
  }

  for (const entry of entries) {
    const approval = entry.approval
    if (!approval || used.has(approval.approvalId)) continue
    const state = approvalState(approval)
    steps.push({
      id: approval.approvalId,
      title: visibleToolLabel(approval.toolName),
      state,
      ...(state === 'waiting' ? { gate: true, ask: approvalQuestion(botName, approval.toolName) } : {})
    })
  }
  return steps
}

/** A single finished tool call is the tool card. A pending approval, or two or more steps, is a trail. */
export function showAsTrail(entries: Entry[]): boolean {
  if (entries.some((entry) => entry.approval?.status === 'pending')) return true
  return entries.filter((entry) => entry.toolCall && entry.toolCall.toolName !== 'pass_turn').length >= 2
}

export function ChatTrail({ bot, entries, title, activity }: { bot: Bot; entries: Entry[]; title?: string; activity?: string }) {
  const steps = trailSteps(entries, bot.name, activity)
  if (steps.length === 0) return null
  const task = title?.trim() || activity?.trim() || undefined
  return (
    <div className="w-full max-w-[min(100%,620px)]">
      <AgentTrail
        steps={steps}
        title={task}
        agent={{ name: bot.name, logo: <BotAvatar bot={bot} size={12} /> }}
      />
    </div>
  )
}
