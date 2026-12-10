import { ACTIVITY_FRESH_MS, type CompanionSnapshot } from '@shared/activity-companion'
import type { BotLiveState, Entry } from '@shared/domain'

export const COMPANION_WIDTH = 76
export const COMPANION_HEIGHT = 144

export function companionBounds(area: { x: number; y: number; width: number; height: number }, expanded = false, chat = false) {
  const width = Math.min(area.width, chat ? 484 : expanded ? 294 : COMPANION_WIDTH)
  const height = Math.min(area.height, chat ? 478 : COMPANION_HEIGHT)
  const inset = Math.min(8, Math.max(0, area.width - width))
  return { x: area.x + area.width - width - inset, y: area.y + Math.floor((area.height - height) / 2), width, height }
}

const toolLabels: Record<string, string> = {
  publish_dashboard_report: 'Publishing a report to Library',
  save_dashboard_card: 'Saving a dashboard card', list_dashboard_cards: 'Checking saved dashboard cards',
  read_file: 'Reading a file', write_file: 'Writing a file',
  ask_user: 'Preparing a question', send_to_agent: 'Contacting a teammate', run_command: 'Running a command'
}
const activityKey = (botId: string, conversationId: string) => JSON.stringify([botId, conversationId])
export function shortReply(text: string) {
  const flat = text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/gu, ' ').trim()
  const chars = Array.from(flat)
  return chars.length > 90 ? chars.slice(0, 89).join('').trimEnd() + '…' : flat
}

interface FinishedReply { botId: string; conversationId: string; expires: number; preview?: string; unread: number }
export class CompanionActivity {
  recent?: { botId: string; conversationId: string }
  readonly finished = new Map<string, FinishedReply>()
  readonly tools = new Map<string, Map<string, string>>()

  tool(entry: Entry) {
    if (entry.kind !== 'tool-call' || !entry.toolCall || entry.author.kind !== 'bot') return
    const key = activityKey(entry.author.botId, entry.conversationId)
    const { callId, toolName, status } = entry.toolCall
    if (status === 'running') {
      const calls = this.tools.get(key) ?? new Map<string,string>()
      calls.set(callId, Object.hasOwn(toolLabels, toolName) ? toolLabels[toolName]! : 'Using a tool')
      this.tools.set(key, calls)
    } else {
      const calls = this.tools.get(key)
      calls?.delete(callId)
      if (!calls?.size) this.tools.delete(key)
    }
  }

  reply(botId: string, conversationId: string, text: string | undefined, unread: number, now: number) {
    this.recent = { botId, conversationId }
    const key = activityKey(botId, conversationId)
    this.finished.set(key, { botId, conversationId, expires: now + 8_000, unread, preview: text && shortReply(text) })
  }

  state({ botId, conversationId, phase }: BotLiveState) {
    const key = activityKey(botId, conversationId)
    if (phase === 'idle') this.tools.delete(key)
    else this.finished.delete(key)
  }

  dismiss(botId: string, conversationId: string) {
    const key = activityKey(botId,conversationId)
    this.finished.delete(key)
    this.tools.delete(key)
    if (this.recent?.botId === botId && this.recent.conversationId === conversationId) {
      const fallback = [...this.finished.values()].sort((a,b) => b.expires-a.expires)[0]
      this.recent = fallback && { botId:fallback.botId, conversationId:fallback.conversationId }
    }
  }

  forget(conversationId: string) {
    if (this.recent?.conversationId === conversationId) this.recent = undefined
    for (const [key, item] of this.finished) if (item.conversationId === conversationId) this.finished.delete(key)
    for (const key of this.tools.keys()) if (JSON.parse(key)[1] === conversationId) this.tools.delete(key)
  }
  clear() { this.tools.clear(); this.finished.clear(); this.recent = undefined }
}

/** Raw tool names, inputs, engine activity and partial messages never reach the desktop renderer. */
export function companionSnapshot(states: BotLiveState[], name: (id: string) => string | undefined, now: number, activity?: CompanionActivity): {
  snapshot: CompanionSnapshot
  targets: Map<string, string>
  expiresAt?: number
} {
  const items: CompanionSnapshot['items'] = [], targets = new Map<string, string>()
  let expiresAt: number | undefined
  for (const item of states) {
    // Waiting is a live, explicitly held human-input gate. It can legitimately last many minutes.
    const expiry = item.phase === 'waiting' ? Infinity : item.updatedAt + ACTIVITY_FRESH_MS
    if (item.phase === 'idle' || !Number.isFinite(item.updatedAt) || expiry <= now) continue
    const botName = name(item.botId)
    if (!botName) continue
    const key = activityKey(item.botId, item.conversationId)
    if (targets.has(key)) continue
    targets.set(key, item.conversationId)
    const call = activity?.tools.get(key)?.values().next().value
    const detail = item.phase === 'waiting'
      ? (item.activity === 'Waiting for your answer' || item.activity === 'Waiting for your approval' ? item.activity : 'Waiting for input')
      : call
    items.push({ key, name: botName, phase: item.phase, ...(detail && { detail }) })
    if (Number.isFinite(expiry) && (expiresAt === undefined || expiry < expiresAt)) expiresAt = expiry
  }
  for (const [key, reply] of activity?.finished ?? []) {
    if (reply.expires <= now) { activity!.finished.delete(key); continue }
    const botName = name(reply.botId)
    if (targets.has(key) || !botName) continue
    targets.set(key, reply.conversationId)
    items.push({ key, name: botName, phase: 'finished', ...(reply.preview && { preview: reply.preview }), unread: reply.unread })
    if (expiresAt === undefined || reply.expires < expiresAt) expiresAt = reply.expires
  }
  const recent = activity?.recent
  if (recent) {
    const key = activityKey(recent.botId, recent.conversationId), botName = name(recent.botId)
    if (!targets.has(key) && botName) {
      targets.set(key, recent.conversationId)
      items.push({ key, name: botName, phase: 'recent' })
    }
  }
  items.sort((a, b) => Number(b.phase === 'waiting') - Number(a.phase === 'waiting') ||
    Number(a.phase === 'recent') - Number(b.phase === 'recent') || Number(b.phase === 'finished') - Number(a.phase === 'finished') ||
    a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
  return { snapshot: { items }, targets, expiresAt }
}
