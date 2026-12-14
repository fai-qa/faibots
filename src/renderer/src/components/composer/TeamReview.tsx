import { useState } from 'react'
import type { Bot } from '@shared/domain'
import { MAX_BRIEF_LENGTH, type DirectoryItem, type TeamRequest } from '@shared/team'
import { isComposerToken } from '@shared/composer-trigger'
import { resolveAddressing } from '@shared/mentions'
import { addressing, specialists, suggestedBrief, type BotChoice, type ChatDraft } from '../../lib/composer-draft'
import { basename } from '../../lib/format'
import { BotAvatar } from '../avatar/BotAvatar'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { TextArea, TextInput } from '../ui/Field'

export function buildRequest(draft: ChatDraft, lead: Bot, items: Map<string, DirectoryItem>, groupMembers?: Bot[]): TeamRequest | string {
  if (groupMembers) {
    try {
      const named = resolveAddressing(draft.text, groupMembers, addressing(draft))
      if (named.everyone || named.ids.some(id => id !== lead.id)) return 'Send group mentions separately. Only the coordinator replies to specialist requests.'
    } catch { return 'Remove the outdated group mention and select the member again.' }
  }
  const source = items.get(lead.id)
  if (!source || source.issue) return source?.issue ?? 'Choose an available coordinator.'
  const selected = specialists(draft)
  if (!selected.length) return 'Select a specialist first.'
  if (draft.replyToId) return 'Remove the reply link before asking specialists. Use a self-contained brief.'
  if (source.ask === 'never') return `Asking other bots is off in ${lead.name}’s permissions.`
  const plan: TeamRequest = { coordinator: { botId: lead.id, revision: source.revision }, requests: [] }
  const seen = new Set([lead.id])
  for (const pick of selected) {
    const person = items.get(pick.botId)
    if (!person || person.issue) return person?.issue ?? `Remove ${pick.token} or restore it before sending.`
    if (person.remaining === 0) return `${pick.token} has reached its daily limit.`
    if (!isComposerToken(draft.text, pick.start, pick.token)) return 'A selected name changed. Choose it again.'
    if (seen.has(person.botId)) return 'Use each specialist once, separately from the coordinator.'
    seen.add(person.botId)
    const brief = (pick.brief ?? suggestedBrief(draft, pick)).trim()
    if (!brief || brief.length > MAX_BRIEF_LENGTH) return `Write a brief of up to ${MAX_BRIEF_LENGTH.toLocaleString()} characters for ${pick.token}.`
    const mode = pick.role === 'assign' ? 'assign' : 'ask'
    const deliverable = pick.deliverable?.trim()
    if (mode === 'assign' && source.assign === 'never') return 'Use Ask once or review fai’s assignment permissions.'
    if (mode === 'assign' && !deliverable) return `Describe what ${pick.token} should return.`
    const files = (pick.shared ?? []).map(path => draft.attachmentPaths.indexOf(path))
    if (files.some(i => i < 0)) return 'A shared file was removed. Select the files again.'
    plan.requests.push({ botId: person.botId, revision: person.revision, mode, brief, files, ...(mode === 'assign' && { deliverable }) })
  }
  return plan
}

export function TeamReview({ draft, group, lead, people, items, update, onSend, onClose, sending, skillIssue }: {
  skillIssue?: string
  draft: ChatDraft
  group?: Bot[]
  lead: Bot
  people: Map<string, Bot>
  items: Map<string, DirectoryItem>
  update: (changes: Partial<ChatDraft>) => void
  onSend: (plan: TeamRequest) => void
  onClose: () => void
  sending: boolean
}) {
  const [seen] = useState(() => items)
  const selected = specialists(draft)
  const source = items.get(lead.id)
  const changed = [lead.id, ...selected.map(p => p.botId)].some(id => items.get(id)?.revision !== seen.get(id)?.revision)
  const plan = buildRequest(draft, lead, items, group)
  const problem = skillIssue || (typeof plan === 'string' ? plan : changed ? 'A recipient or model changed. Close and reopen this review.' : '')
  const skillsFor = (botId: string) => {
    const picks = draft.skills?.filter(pick => pick.selection.botId === botId)
    return picks?.length ? <p className="break-words">Selected skills · {picks.map(pick => pick.token).join(', ')}</p> : null
  }
  const edit = (pick: BotChoice, patch: Partial<BotChoice>) =>
    update({ choices: draft.choices?.map(item => item === pick ? { ...item, ...patch } : item) })

  return (
    <Dialog title="Review specialist requests" width={590} onClose={onClose}
      description={`${lead.name} will combine the answers here. Each specialist gets only its brief and checked files, with its usual memory and tool permissions.`}
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={sending}>Back</Button>
        <Button variant="primary" disabled={sending || !!problem} onClick={() => {
          if (!problem && typeof plan !== 'string') onSend(plan)
        }}>{sending ? 'Sending…' : 'Send requests'}</Button>
      </>}>
      <div className="space-y-3 text-[13px]">
        <div className="space-y-1 rounded-control bg-sunken px-3 py-2.5 text-fg-2">
          <div className="font-medium text-fg"><bdi>{lead.name}</bdi> · {source?.route}</div>
          {skillsFor(lead.id)}
          <p>{group ? 'This group keeps the message, files and results. Other bots do not join the group.' :
            'Your message and all attached files stay in this chat with the coordinator.'}</p>
          <p>Up to {selected.length + 1} bot turns. Each uses its own model and may incur charges. Tool approvals still apply.</p>
        </div>
        {selected.map(pick => {
          const bot = people.get(pick.botId)
          const person = items.get(pick.botId)
          const share = pick.shared ?? []
          return (
            <fieldset key={pick.start} disabled={sending} className="min-w-0 space-y-2.5 rounded-card border border-line p-3">
              <div className="flex items-center gap-2">
                {bot && <BotAvatar bot={bot} size={28}/>}
                <div className="min-w-0">
                  <div className="break-words font-medium"><bdi>{bot?.name ?? 'Unavailable'}</bdi> · @{bot?.handle ?? pick.token.slice(1)}</div>
                  <div className="break-words text-[12px] text-fg-3">{person?.route} {person?.billing && '· ' + person.billing}
                    {person?.remaining != null && ` · ${person.remaining} left today`}</div>
                </div>
              </div>
              {skillsFor(pick.botId)}
              {bot && pick.token !== '@' + bot.handle && <p role="status">This bot was renamed from {pick.token}. Review its current handle.</p>}
              <label className="block space-y-1">
                <span>{pick.role === 'assign' ? 'Task' : 'Question'}</span>
                <TextArea rows={3} dir="auto" maxLength={MAX_BRIEF_LENGTH} aria-label={`Brief for ${pick.token}`}
                  value={pick.brief ?? suggestedBrief(draft, pick)} onChange={event => edit(pick, { brief: event.target.value })}/>
              </label>
              {pick.role === 'assign' && (
                <label className="block space-y-1">
                  <span>What should come back?</span>
                  <TextInput dir="auto" aria-label={`Deliverable from ${pick.token}`} placeholder="For example, three recommendations with reasons"
                    maxLength={1000} value={pick.deliverable ?? ''} onChange={event => edit(pick, { deliverable: event.target.value })}/>
                </label>
              )}
              {draft.attachmentPaths.map(path => {
                const duplicate = draft.attachmentPaths.some(other => other !== path && basename(path) === basename(other))
                const label = duplicate ? path : basename(path)
                return (
                <label key={path} className="flex cursor-pointer items-center gap-2 py-1" title={path}>
                  <input type="checkbox" checked={share.includes(path)} aria-label={`Share ${label} with ${pick.token}`}
                    onChange={event => edit(pick, { shared: event.target.checked ? [...share, path] : share.filter(item => item !== path) })}/>
                  <span className="min-w-0 break-all">Share <bdi>{label}</bdi></span>
                </label>
                )
              })}
            </fieldset>
          )
        })}
        {problem && <p role="status" className="text-danger-fg">{problem}</p>}
      </div>
    </Dialog>
  )
}
