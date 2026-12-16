// Message box: Enter sends, Shift+Enter adds a line, @ opens the mention menu,
// files attach through the native picker. Drafts are kept per conversation.

import { ContextCapture } from './ContextCapture'
import { VoiceControl } from '../voice/VoiceControl'
import clsx from 'clsx'
import { ArrowUp, AtSign, BookOpen, CornerUpLeft, FileText, Paperclip, Scan, Square, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Bot, Id } from '@shared/domain'
import { availabilityIssue } from '@shared/bot-availability'
import { resolveAddressing } from '@shared/mentions'
import type { TeamRequest } from '@shared/team'
import { addressing } from '../../lib/composer-draft'
import { invoke } from '../../lib/bridge'
import { basename, plainPreview } from '../../lib/format'
import { useData } from '../../store/data'
import { reportError } from '../../store/actions'
import { setDraft, toast, useUi, type Draft } from '../../store/ui'
import { modelSetupIssue } from '../../lib/providers'
import { ModelSetupPrompt } from '../details/ModelPicker'
import { TeamReview } from './TeamReview'
import type { FileFormat } from '../../lib/office/download'
import type { VisualStart } from '../../lib/output-options'
import { VisualExportDialog } from '../insights/VisualExportDialog'
import { useComposerMenu } from './useComposerMenu'

const MAX_ATTACHMENTS = 6
const EMPTY: Draft = { text: '', attachmentPaths: [] }

interface ComposerProps {
  draftKey: string
  placeholder: string
  members: Bot[]
  allowEveryone: boolean
  /** A bot is working: show Stop next to Send. */
  busy?: boolean
  onSend: (draft: Draft, team?: TeamRequest) => boolean | void | Promise<boolean | void>
  onStop?: () => void
  onShare?: (format?: FileFormat) => void
  /** For the reply chip. */
  conversationId?: Id
  disabled?: boolean
  autoFocus?: boolean
  /** The empty chat already has a setup button. Sending still requires a configured model. */
  setupInWelcome?: boolean
}

export function Composer({ draftKey, placeholder, members, allowEveryone, busy, onSend, onStop, onShare, conversationId, disabled, autoFocus = true, setupInWelcome }: ComposerProps) {
  const draft = useUi((s) => s.drafts[draftKey]) ?? EMPTY
  const providers = useData((s) => s.providers)
  const directBot = !allowEveryone && members.length === 1 ? members[0] : undefined
  const setup = directBot && modelSetupIssue(directBot.model, providers)
  const focusTick = useUi((s) => s.focusComposer)
  const ref = useRef<HTMLTextAreaElement>(null)
  const [visual, setVisual] = useState<VisualStart>()
  const picker = useComposerMenu({ ref, draftKey, draft, conversationId, members, group: allowEveryone,
    commands: { attach: () => void attach(), capture: () => setCapturing(true), visual: setVisual, onShare,
      full: draft.attachmentPaths.length >= MAX_ATTACHMENTS } })
  const [reviewing, setReviewing] = useState(false)
  const sendingNow = useRef(false)
  const [sending, setSending] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [voiceHost, setVoiceHost] = useState<HTMLDivElement | null>(null)
  const voice = conversationId && directBot?.isPrimary && directBot.name === 'fai' && typeof window !== 'undefined'
    ? window.faiVoice : undefined

  const replyTarget = useData((s) => (draft.replyToId && conversationId ? s.entries[conversationId]?.find((e) => e.id === draft.replyToId) : undefined))
  const replyAuthor = useData((s) => (replyTarget?.author.kind === 'bot' ? s.botMap.get(replyTarget.author.botId)?.name : undefined))

  const update = (patch: Partial<Draft>) => setDraft(draftKey, { ...draft, ...patch })

  useEffect(() => {
    if (autoFocus) ref.current?.focus()
    setReviewing(false)
    setVisual(undefined)
  }, [draftKey, autoFocus])

  useEffect(() => {
    if (focusTick) ref.current?.focus()
  }, [focusTick])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    if (el === document.activeElement) document.dispatchEvent(new Event('faibots:draft'))
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.4))}px`
  }, [draft.text])

  const send = async (team?: TeamRequest) => {
    if (disabled || setup || sendingNow.current || picker.problem) return
    if (!draft.text.trim() && draft.attachmentPaths.length === 0) return
    picker.reset()
    if (!team && picker.selection.length) {
      setReviewing(true)
      return
    }
    sendingNow.current = true
    setSending(true)
    try {
      const ids = team ? [] : resolveAddressing(draft.text, members, addressing(draft)).ids
      const issue = members.filter(bot => bot === directBot || ids.includes(bot.id)).map(availabilityIssue).find(Boolean)
      if (issue) return toast(issue, 'error')
      if (await onSend(draft, team) === false) {
        picker.directory.retry()
        return
      }
      if (useUi.getState().drafts[draftKey] === draft) setDraft(draftKey, EMPTY)
      setReviewing(false)
      ref.current?.focus()
    } catch (error) {
      reportError(error, 'Message kept in drafts.')
    } finally {
      sendingNow.current = false
      setSending(false)
    }
  }

  const attach = async () => {
    try {
      const paths = await invoke('dialog:open-files', { title: 'Attach files' })
      if (!paths.length) return
      const current = useUi.getState().drafts[draftKey] ?? EMPTY
      const merged = [...new Set([...current.attachmentPaths, ...paths])]
      if (merged.length > MAX_ATTACHMENTS) toast(`Only ${MAX_ATTACHMENTS} attachments allowed in one message`, 'error')
      setDraft(draftKey, { ...current, attachmentPaths: merged.slice(0, MAX_ATTACHMENTS) })
      ref.current?.focus()
    } catch (err) {
      reportError(err, "Couldn't attach files.")
    }
  }

  const canSend = !sending && !disabled && !setup && !picker.problem && (draft.text.trim().length > 0 || draft.attachmentPaths.length > 0)

  return (
    <div className="mx-auto w-full max-w-[820px] px-5 pb-4">
      {setup && directBot && !setupInWelcome && (
        <div className="mb-2">
          <ModelSetupPrompt key={directBot.id} bot={directBot} issue={setup} />
        </div>
      )}
      {voice && <div className="peer/voice" ref={setVoiceHost} />}
      <div
        className={clsx(
          'peer-has-[[data-voice-review]]/voice:hidden',
          'relative rounded-card border border-line-strong bg-pane shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-[border-color,box-shadow] duration-150 focus-within:border-fg-4 focus-within:shadow-[0_2px_10px_-4px_rgb(0_0_0/0.12)]',
          disabled && 'opacity-60'
        )}
      >
        {picker.popup}
        {visual && <VisualExportDialog start={visual} onClose={() => setVisual(undefined)} />}
        {picker.directory.error && (picker.popup || picker.selection.length > 0) && (
          <button className="mx-3 my-1 text-[12px] text-danger-fg" onClick={picker.directory.retry}>Bot setup unavailable. Retry</button>
        )}
        {reviewing && picker.lead && picker.selection.length > 0 && (
          <TeamReview draft={draft} group={allowEveryone ? members : undefined} lead={picker.lead} people={picker.people} items={picker.directory.items}
            update={update} onSend={team => void send(team)} onClose={() => setReviewing(false)} sending={sending} skillIssue={picker.problem}/>
        )}
        {(!!draft.choices?.length || !!draft.skills?.length) && (
          <div className="scroll-y flex max-h-[90px] flex-wrap gap-1.5 px-3 pt-2">
            {draft.choices?.map(pick => {
              const bot = picker.people.get(pick.botId)
              const label = ({ ask: 'Ask', assign: 'Assign', reference: 'Reference', mention: 'Address' })[pick.role]
              return <button key={pick.start} className="inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-pill border border-line-strong bg-sunken px-2.5 text-[12px] hover:bg-hover"
                type="button" aria-label={`Remove ${label} ${pick.token}`} title="Remove selection" onClick={() => picker.remove(pick)}>
                <span className="truncate">{label} {bot ? '@' + bot.handle : pick.token + ' · unavailable'}</span><X size={12} />
              </button>
            })}
            {draft.skills?.map(pick => {
              const item = picker.directory.items.get(pick.selection.botId)
              const bot = picker.people.get(pick.selection.botId)
              const label = pick.token + (bot ? ' for @' + bot.handle : ' · unavailable')
              return <button key={pick.start} className="inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-pill border border-line-strong bg-sunken px-2.5 text-[12px] hover:bg-hover"
                type="button" aria-label={'Remove ' + label} title={pick.selection.name + ' · ' + (item?.route ?? 'Checking setup') + ' · Remove selection'} onClick={() => picker.remove(pick)}>
                <BookOpen size={13}/><span className="truncate">{label}{item?.readSkill === 'ask' && ' · Approval required'}</span><X size={12}/>
              </button>
            })}
          </div>
        )}
        {!!draft.skills?.length && <div className="mx-4 mt-1 text-[12px] text-fg-3" role="status">
          {picker.problem ? <span className="text-danger-fg">{picker.problem} <button type="button" className="underline" onClick={picker.retrySkills}>Check again</button></span> :
            <>{allowEveryone && !picker.selection.length && 'Only the selected member will reply. '}Each selected skill sends its instructions to that bot’s model for this message.</>}
        </div>}

        {draft.replyToId && (
          <div className="flex items-center gap-2 border-b border-line-soft px-3.5 py-2 text-[12.5px] text-fg-3">
            <CornerUpLeft size={13} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              Replying to <span className="font-medium text-fg-2">{replyTarget ? (replyTarget.author.kind === 'user' ? 'yourself' : (replyAuthor ?? 'Bot')) : 'a message'}</span>
              {replyTarget && `: ${plainPreview(replyTarget.text, 80)}`}
            </span>
            <button type="button" aria-label="Cancel reply" title="Cancel reply" onClick={() => update({ replyToId: undefined })} className="rounded-inner p-0.5 text-fg-3 transition-colors duration-150 hover:bg-hover hover:text-fg">
              <X size={14} />
            </button>
          </div>
        )}

        {draft.attachmentPaths.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-3 pt-3">
            {draft.attachmentPaths.map((p) => (
              <span key={p} title={p} className="inline-flex h-7 max-w-[240px] items-center gap-1.5 rounded-control border border-line bg-sunken pl-2 pr-1 text-[12px] text-fg-2">
                <FileText size={13} className="shrink-0 text-fg-3" />
                <span className="truncate">{basename(p)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${basename(p)}`}
                  onClick={() => update({
                    attachmentPaths: draft.attachmentPaths.filter(x => x !== p),
                    choices: draft.choices?.map(pick => ({ ...pick, shared: pick.shared?.filter(item => item !== p) }))
                  })}
                  className="flex size-5 items-center justify-center rounded-inner text-fg-3 transition-colors duration-150 hover:bg-hover hover:text-fg"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={ref}
          dir="auto"
          rows={1}
          value={draft.text}
          disabled={disabled}
          placeholder={draft.attachmentPaths.length ? 'Add a message, or hit send' : placeholder}
          aria-label={placeholder}
          {...picker.inputProps}
          onKeyDown={(e) => {
            if (picker.handleKey(e)) return
            if (e.key === 'Escape') {
              if (draft.replyToId) {
                e.preventDefault()
                update({ replyToId: undefined })
              }
              return
            }
            if (e.key === 'Enter' && (!e.shiftKey || e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              send()
            }
          }}
          className="scroll-y block max-h-[40vh] w-full resize-none bg-transparent px-4 pb-1 pt-3 text-chat text-fg outline-none placeholder:text-fg-4"
        />

        <div className="flex items-center gap-0.5 px-2 pb-2">
          {capturing && <ContextCapture onClose={() => setCapturing(false)} onAttach={path => {
            const current = useUi.getState().drafts[draftKey] ?? EMPTY
            setDraft(draftKey, { ...current, attachmentPaths: [...current.attachmentPaths, path].slice(0, MAX_ATTACHMENTS) })
          }} />}
          <ToolbarButton label="Capture context" onClick={() => setCapturing(true)} disabled={disabled || draft.attachmentPaths.length >= MAX_ATTACHMENTS}><Scan size={16} /></ToolbarButton>
          <ToolbarButton label="Attach files" onClick={() => void attach()} disabled={disabled}>
            <Paperclip size={16} />
          </ToolbarButton>
          {members.length > 0 && (
            <ToolbarButton label="Mention a bot" onClick={picker.insertAt} disabled={disabled}>
              <AtSign size={16} />
            </ToolbarButton>
          )}
          {!!members.length && <ToolbarButton label="Use a skill ($)" onClick={picker.insertSkill} disabled={disabled}>
            <BookOpen size={16}/>
          </ToolbarButton>}
          {voice && conversationId && (
            <VoiceControl key={conversationId} api={voice} host={voiceHost} conversationId={conversationId}
              blocked={setup ? 'Connect a model to fai before using voice.' :
                disabled || capturing || busy ? 'Wait until fai is ready, then try again.' :
                canSend || draft.replyToId ? 'Send or clear your draft before using voice.' : ''} />
          )}
          <span className="flex-1" />
          {!setup && <span className="mr-2 hidden text-2xs text-fg-4 lg:inline">{picker.selection.length ? 'Enter to review requests' : 'Enter to send, Shift+Enter for a new line'}</span>}
          {busy && onStop && (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop"
              title="Stop every bot in this chat"
              className="mr-1 flex h-9 items-center gap-1.5 rounded-pill border border-line-strong px-3 text-[12.5px] font-medium text-fg transition-[background-color,translate] duration-150 hover:-translate-y-px hover:bg-hover active:translate-y-0"
            >
              <Square size={11} className="fill-current" />
              Stop
            </button>
          )}
          <button
            type="button"
            onClick={() => void send()}
            disabled={!canSend}
            aria-label={picker.selection.length ? 'Review requests' : 'Send message'}
            title={picker.selection.length ? 'Review requests' : 'Send message'}
            className="flex size-11 items-center justify-center rounded-pill bg-ink text-on-ink transition-[opacity,translate] duration-150 hover:-translate-y-px hover:opacity-90 active:translate-y-0 disabled:pointer-events-none disabled:opacity-25"
          >
            <ArrowUp size={17} strokeWidth={2.2} />
          </button>
        </div>
      </div>
    </div>
  )
}

function ToolbarButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-8 items-center justify-center rounded-pill text-fg-3 transition-[background-color,color,translate] duration-150 hover:-translate-y-px hover:bg-hover hover:text-fg active:translate-y-0 disabled:pointer-events-none disabled:opacity-40"
    >
      {children}
    </button>
  )
}
