import clsx from 'clsx'
import { bubbleStyle } from './bubble-style'
import { useEffect, useState } from 'react'
import { invoke, on } from '../../lib/bridge'
import { CircleAlert, Copy, CornerUpLeft, Download, FileText, Image as ImageIcon, Pencil, RotateCcw } from 'lucide-react'
import type { Conversation, Entry } from '@shared/domain'
import { lastActivityLabel, liveKey, useData } from '../../store/data'
import { activityLabel } from '../../lib/activity'
import { setDraft, toast, useUi } from '../../store/ui'
import { resend } from '../../store/actions'
import { formatBytes, formatFull, plainPreview, visibleMessage } from '../../lib/format'
import { Markdown } from './Markdown'
import { TeamReceipt } from './TeamReceipt'
import { maskShareCredentials } from './chat-share'
import { Dialog } from '../ui/Dialog'
import { ExportButtons } from '../ui/ExportButtons'
import { Field, TextArea } from '../ui/Field'

export function AttachmentChips({ entry, onInk }: { entry: Entry; onInk?: boolean }) {
  if (!entry.attachments.length) return null
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {entry.attachments.map((a) => {
        const Icon = a.mimeType.startsWith('image/') ? ImageIcon : FileText
        return (
          <span
            key={a.id}
            title={a.path}
            className={clsx(
              'inline-flex h-7 max-w-[240px] items-center gap-1.5 rounded-lg px-2 text-[12px]',
              onInk ? 'bg-white/14 text-inherit' : 'border border-line bg-pane text-fg-2'
            )}
          >
            <Icon size={13} className="shrink-0 opacity-70" />
            <span className="truncate">{a.name}</span>
            {a.sizeBytes > 0 && <span className="shrink-0 opacity-60">{formatBytes(a.sizeBytes)}</span>}
          </span>
        )
      })}
    </div>
  )
}

function ReplyQuote({ entry }: { entry: Entry }) {
  const target = useData((s) => (entry.replyToId ? s.entries[entry.conversationId]?.find((e) => e.id === entry.replyToId) : undefined))
  const author = useData((s) => (target?.author.kind === 'bot' ? s.botMap.get(target.author.botId) : undefined))
  if (!entry.replyToId) return null
  const name = target ? (target.author.kind === 'user' ? 'You' : (author?.name ?? 'Bot')) : 'an earlier message'
  return (
    <button
      type="button"
      onClick={() => document.getElementById(`entry-${entry.replyToId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
      className="mb-1 flex max-w-full items-center gap-1 text-[12px] text-fg-3 hover:text-fg-2"
      aria-label="Jump to replied message"
    >
      <CornerUpLeft size={12} className="shrink-0" />
      <span className="truncate">
        Replying to <span className="font-medium">{name}</span>
        {target && `: ${plainPreview(visibleMessage(target), 70)}`}
      </span>
    </button>
  )
}

function ProjectInstruction({ entry }: { entry: Entry }) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState<string | null>()
  useEffect(() => {
    if (!open) return
    let live = true
    const close = () => { live = false; setValue(undefined); setOpen(false) }
    const off = [on('journey:changed', close), on('settings:changed', close), on('bots:changed', close)]
    void invoke('session:instruction', { conversationId: entry.conversationId, entryId: entry.id })
      .then((text) => { if (live) setValue(text) })
      .catch(() => { if (live) setValue(null) })
    return () => { live = false; off.forEach((unsubscribe) => unsubscribe()) }
  }, [open, entry.conversationId, entry.id])
  return <div className="mt-1 text-[12px]">
    <button type="button" aria-expanded={open} className="underline" onClick={() => { setValue(undefined); setOpen(!open) }}>
      {open ? 'Hide my instruction' : 'Show my instruction'}
    </button>
    {open && <p dir="auto" className="mt-1 whitespace-pre-wrap">{value === undefined ? 'Checking access…' : value ?? 'This selection is unavailable.'}</p>}
  </div>
}

function StreamingStatus({ entry }: { entry: Entry }) {
  const author = entry.author
  const state = useData(s => author.kind === 'bot' ? s.live[liveKey(entry.conversationId, author.botId)] : undefined)
  return <span className="shimmer-text text-chat font-medium">{state ? state.stale ? lastActivityLabel(state) : activityLabel(state) : 'Receiving a reply'}</span>
}

export function MessageBubble({
  entry,
  conv,
  first,
  hideReplyQuote,
  colored
}: {
  entry: Entry
  conv: Conversation
  first: boolean
  hideReplyQuote?: boolean
  /** Fill the user bubble with the bot colour (Appearance > Accent). */
  colored?: string
}) {
  const failed = useData((s) => (entry.clientNonce ? s.failed[entry.clientNonce] : undefined))
  const isUser = entry.author.kind === 'user'
  const team = isUser && entry.kind === 'message' && entry.meta?.team
  const local = entry.id.startsWith('local-')
  const pending = local && !failed
  const empty = entry.isStreaming && !entry.text
  const readOnly = conv.kind === 'exchange'
  // Project questions and work replies contain task-specific instructions and
  // identifiers. They belong to their original review, never a fresh draft.
  const managedReply = entry.clientNonce?.startsWith('project-result-') || entry.clientNonce?.startsWith('work-')
  const editCopy = () => {
    const draft = useUi.getState().drafts[conv.id]
    if (draft?.text || draft?.attachmentPaths.length || draft?.replyToId) {
      toast('Finish or clear your current draft before editing a copy.')
      return
    }
    setDraft(conv.id, { text: entry.text, attachmentPaths: [] })
    useUi.setState(s => ({ focusComposer: s.focusComposer + 1 }))
    if (entry.attachments.length) toast('Only the text was copied. Attach any files you want to send again.')
  }
  const [review, setReview] = useState<string>()

  const reply = () => {
    const key = conv.id
    const draft = useUi.getState().drafts[key] ?? { text: '', attachmentPaths: [] }
    setDraft(key, { ...draft, replyToId: entry.id })
    useUi.setState((s) => ({ focusComposer: s.focusComposer + 1 }))
  }

  return (
    <div id={`entry-${entry.id}`} className={clsx('group/msg relative flex flex-col', team && 'min-w-0 max-w-full', isUser ? 'items-end' : 'items-start')}>
      {entry.replyToId && !hideReplyQuote && <ReplyQuote entry={entry} />}
      <div
        title={formatFull(entry.createdAt)}
        data-entry-text
        className={bubbleStyle(isUser, first, colored || undefined, !!pending)}
      >
        {empty ? (
          <StreamingStatus entry={entry} />
        ) : entry.text ? (
          <Markdown text={visibleMessage(entry)} streaming={entry.isStreaming} onInk={isUser} />
        ) : null}
        {isUser && entry.clientNonce?.startsWith('project-result-') && <ProjectInstruction entry={entry} />}
        <AttachmentChips entry={entry} onInk={isUser} />
      </div>
      {isUser && !!entry.meta?.selectedSkills?.length && <div className="mt-1 max-w-full text-end text-xs text-fg-3 [overflow-wrap:anywhere]">
        Selected {entry.meta.selectedSkills.map(pick => '$' + pick.name + ' for @' + pick.handle).join(' · ')}
      </div>}
      {team && !local && <TeamReceipt entry={entry} team={team} />}
      {pending && <span className="mt-1 text-2xs text-fg-4">Sending…</span>}
      {failed && (!team || local) && (
        <span className="mt-1 flex items-center gap-1.5 text-[12px] text-danger-fg" title={failed}>
          <CircleAlert size={13} />
          {team ? 'Send unconfirmed. Check this chat before making another request with @.' : (
            <>
              Failed to send
              <button type="button" onClick={() => resend(entry)} className="flex items-center gap-1 font-medium underline-offset-2 hover:underline">
                <RotateCcw size={12} />
                Resend
              </button>
            </>
          )}
        </span>
      )}
      {!empty && !pending && (
        <div
          className={clsx(
            'pointer-events-none absolute -top-3 z-10 flex items-center gap-0.5 rounded-lg border border-line bg-elevated p-0.5 opacity-0 shadow-pop group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100',
            isUser ? 'right-2' : 'left-2'
          )}
          role="toolbar"
          aria-label="Message actions"
        >
          <ActionButton label="Copy" icon={Copy} onClick={() => void navigator.clipboard?.writeText(visibleMessage(entry))} />
          {entry.kind === 'message' && entry.author.kind === 'bot' && !entry.isStreaming && entry.text.trim() &&
            <ActionButton label="Export reply" icon={Download} onClick={() => setReview(maskShareCredentials(entry.text))} />}
          {!readOnly && <ActionButton label="Reply" icon={CornerUpLeft} onClick={reply} />}
          {!readOnly && isUser && entry.kind === 'message' && entry.text.trim() && !managedReply &&
            <ActionButton label="Edit text as a new message" icon={Pencil} onClick={editCopy} />}
        </div>
      )}
      {review !== undefined && <Dialog title="Export reply" width={670} onClose={() => setReview(undefined)}
        description="Only this text goes into the file. Masking can miss credentials. Check for keys, passwords and private details before saving offline.">
        <div className="space-y-4">
          <Field label="Review and edit">
            <TextArea aria-label="Reply to export" rows={11} value={review} onChange={event => setReview(event.target.value)} />
          </Field>
          <ExportButtons disabled={!review.trim()} source={() => {
            const text = maskShareCredentials(review)
            setReview(text)
            return text
          }} />
        </div>
      </Dialog>}
    </div>
  )
}

function ActionButton({ label, icon: Icon, onClick }: { label: string; icon: typeof Copy; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="flex size-6 items-center justify-center rounded-md text-fg-3 hover:bg-hover hover:text-fg">
      <Icon size={13} />
    </button>
  )
}
