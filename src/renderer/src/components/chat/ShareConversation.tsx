import { Copy, Download, FileText, MessageSquareText } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Conversation } from '@shared/domain'
import { errorMessage, invoke } from '../../lib/bridge'
import { conversationTitle, membersOf } from '../../lib/bots'
import { nonce } from '../../lib/format'
import { liveFor, upsertEntry, useData } from '../../store/data'
import { openDetails, setDraft, useUi } from '../../store/ui'
import { appendLiteral } from '../../lib/composer-draft'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ExportButtons } from '../ui/ExportButtons'
import type { FileFormat } from '../../lib/office/download'
import { documentFormats } from '../../lib/output-options'
import { Field, Select, TextArea } from '../ui/Field'
import { maskShareCredentials, readShareSnapshot, saveShareMarkdown, shareMarkdown, shareMessages, summaryPrompt, summarySendRequest, type ShareMessage } from './chat-share'

export function ShareConversation({ conv, onClose, preferred }: { conv: Conversation; onClose: () => void; preferred?: FileFormat }) {
  const format = documentFormats.find(([key]) => key === preferred)?.[1]
  const bots = useData((state) => state.botMap)
  const providers = useData((state) => state.providers)
  const chatBusy = useData((state) => liveFor(state.live, conv.id).some((turn) => !turn.stale))
  const members = membersOf(conv, bots)
  const [responderId, setResponderId] = useState(() => members.find((bot) => bot.isPrimary)?.id ?? members[0]?.id ?? '')
  const responder = bots.get(responderId)
  const provider = providers.find((row) => row.id === responder?.model.providerId && row.enabled)
  const title = conversationTitle(conv, bots)
  const [messages, setMessages] = useState<ShareMessage[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [stage, setStage] = useState<'choose' | 'review'>('choose')
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [copying, setCopying] = useState(false)
  const [limit, setLimit] = useState(30)
  const [draftKind, setDraftKind] = useState<'messages' | 'summary'>('messages')
  const [summarizing, setSummarizing] = useState(false)
  const sending = useRef(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true); setLoadFailed(false); setError('')
    void readShareSnapshot(conv.id, (request) => invoke('conv:entries', request), () => cancelled).then((entries) => {
      if (cancelled) return
      const rows = shareMessages(entries, bots)
      setMessages(rows)
      setSelected(new Set(rows.map((row) => row.id)))
    }).catch((failure) => { if (!cancelled) { setLoadFailed(true); setError(errorMessage(failure)) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [conv.id, attempt])

  const chosen = useMemo(() => messages.filter((message) => selected.has(message.id)), [messages, selected])
  const choose = (id: string, checked: boolean) => setSelected((previous) => {
    const next = new Set(previous)
    if (checked) next.add(id); else next.delete(id)
    return next
  })
  const review = () => {
    setText(shareMarkdown(title, chosen)); setDraftKind('messages'); setStage('review'); setError(''); setNotice('')
  }
  const writeSummary = () => {
    setText(maskShareCredentials(`# ${title.replace(/[\r\n]+/g, ' ')}\n\n`))
    setDraftKind('summary'); setStage('review'); setError(''); setNotice('')
  }
  const prepareSummary = () => {
    const existing = useUi.getState().drafts[conv.id]
    const prompt = summaryPrompt(chosen)
    setDraft(conv.id, appendLiteral(existing, prompt))
    useUi.setState((state) => ({ focusComposer: state.focusComposer + 1 }))
    onClose()
  }
  const summarize = async () => {
    if (sending.current) return
    setError(''); setNotice('')
    if (!responder || !provider) { setError('Choose an enabled model in the selected bot’s Profile before asking for a summary.'); return }
    if (chatBusy) { setError('Wait for this chat to finish its current reply, then summarize.'); return }
    sending.current = true; setSummarizing(true)
    try {
      const request = summarySendRequest(conv, responder, chosen, nonce())
      const saved = await invoke('conv:send', request)
      upsertEntry(saved)
      // Leave the composer's unsent text, attachments and reply target exactly as they were.
      onClose()
    } catch (failure) { setError(errorMessage(failure)) }
    finally { sending.current = false; setSummarizing(false) }
  }
  const copy = async () => {
    setError(''); setNotice(''); setCopying(true)
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable. Use Save Markdown instead.')
      const reviewed = maskShareCredentials(text)
      setText(reviewed)
      await navigator.clipboard.writeText(reviewed)
      setNotice('Copied. Paste it only where you want to share it.')
    } catch (failure) { setError(errorMessage(failure)) } finally { setCopying(false) }
  }
  const save = () => {
    setError(''); setNotice('')
    try {
      const reviewed = maskShareCredentials(text)
      setText(reviewed); saveShareMarkdown(title, reviewed)
      setNotice('Markdown download requested. Nothing was published online.')
    } catch (failure) { setError(errorMessage(failure)) }
  }

  return <Dialog title={format ? `Export to ${format}` : 'Summary & share'}
    description={format ? `Choose the messages, review the text, then select ${format} to save a local copy.` :
      'Choose what to include, then review the exact text. Copy and save stay local. Summarize in chat sends a request to your chosen model.'} onClose={onClose} width={760}
    footer={stage === 'review' ? <div className="flex w-full flex-wrap items-center justify-end gap-2">
      <Button variant="ghost" onClick={onClose}>Close</Button>
      <span className="flex-1" />
      <Button icon={Download} disabled={!text.trim()} onClick={save}>Save Markdown</Button>
      <Button variant="primary" icon={Copy} disabled={!text.trim() || copying} onClick={() => void copy()}>{copying ? 'Copying…' : 'Copy text'}</Button>
    </div> : <div className="flex w-full flex-wrap items-center justify-end gap-2">
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant="primary" icon={FileText} disabled={loading || loadFailed || !chosen.length || summarizing} onClick={review}>Review {chosen.length || ''} {chosen.length === 1 ? 'message' : 'messages'}</Button>
    </div>}>
    <div className="space-y-4">
      {loading ? <p role="status" className="text-ui text-fg-3">Loading the conversation…</p> : stage === 'choose' && <>
        <div className="space-y-3 rounded-xl border border-line-soft p-3">
          <div><p className="text-ui font-medium">Need a shorter version?</p><p className="mt-1 text-[12px] text-fg-3">Generate a summary in this chat, then reopen this dialog and select that reply to share it. Your unsent draft stays unchanged.</p></div>
          {conv.kind !== 'exchange' && <>
            {members.length > 1 && <Field label="Summarize with"><Select value={responderId} onChange={(event) => setResponderId(event.target.value)} disabled={summarizing}>{members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</Select></Field>}
            <p className="text-[12px] text-fg-3">{provider && responder ? `Uses ${responder.name}'s model (${responder.model.modelId || provider.defaultModelId || provider.label}) with this chat's context and reply rules. Provider limits and costs apply.` : 'Assign an enabled model in the selected bot’s Profile to generate a summary.'}</p>
            {chatBusy && <p className="text-[12px] text-fg-3">Wait for the current reply to finish before generating a summary.</p>}
          </>}
          <div className="flex flex-wrap gap-2">
            {conv.kind !== 'exchange' && <Button size="sm" variant="primary" icon={MessageSquareText} onClick={() => void summarize()} disabled={loadFailed || !chosen.length || !provider || chatBusy || summarizing}>{summarizing ? 'Requesting summary…' : 'Summarize in chat'}</Button>}
            {conv.kind !== 'exchange' && !provider && <Button size="sm" onClick={() => { onClose(); openDetails('profile', responderId || null) }}>Set up model</Button>}
            <Button size="sm" onClick={writeSummary} disabled={loadFailed || summarizing}>Write summary</Button>
            {conv.kind !== 'exchange' && <Button size="sm" variant="ghost" onClick={prepareSummary} disabled={loadFailed || !chosen.length || summarizing}>Prepare prompt instead</Button>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto text-ui font-semibold">Messages to include <span className="font-normal text-fg-3">{chosen.length} of {messages.length}</span></h3>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(messages.map((message) => message.id)))} disabled={!messages.length}>Select all</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} disabled={!chosen.length}>Clear selection</Button>
        </div>
        <p className="text-[12px] leading-relaxed text-fg-3">Snapshot taken when this dialog opens. Only completed message text is included. Attachments, tool activity, internal metadata and system events are omitted.</p>
        {!messages.length && !error && <p className="rounded-lg bg-hover p-4 text-ui text-fg-3">No completed messages to share yet.</p>}
        <div className="max-h-[260px] overflow-y-auto rounded-xl border border-line-soft">
          {messages.slice(0, limit).map((message) => <label key={message.id} className="flex cursor-pointer items-start gap-3 border-b border-line-soft px-3 py-3 last:border-b-0 hover:bg-hover">
            <input type="checkbox" checked={selected.has(message.id)} onChange={(event) => choose(message.id, event.target.checked)} className="mt-1" aria-label={`Include message ${message.seq} from ${message.speaker}`} />
            <span className="min-w-0"><span className="block text-[12px] font-semibold text-fg">{message.speaker}</span><span className="mt-1 line-clamp-2 block whitespace-pre-wrap break-words text-[12px] text-fg-3">{maskShareCredentials(message.text).slice(0, 400)}</span></span>
          </label>)}
          {messages.length > limit && <Button variant="ghost" className="w-full" onClick={() => setLimit((count) => count + 30)}>Show more messages</Button>}
        </div>
      </>}
      {stage === 'review' && <>
        <p className="text-[12px] text-fg-3">{draftKind === 'summary' ? 'Your summary draft. Add the points you want to share below.' : `${chosen.length} selected messages. This is a transcript draft, not an AI summary. Edit or remove anything before copying or saving.`}</p>
        <Field label={draftKind === 'summary' ? 'Write your summary' : 'Review and edit'}>
          <TextArea rows={13} value={text} onChange={(event) => { setText(event.target.value); setNotice('') }} aria-label="Share draft" />
        </Field>
        <p className="text-[12px] leading-relaxed text-fg-3">Masking can miss credentials. Check for keys, passwords, names and private business information before sharing.</p>
        <ExportButtons preferred={preferred} disabled={!text.trim()} source={() => {
          const reviewed = maskShareCredentials(text)
          setText(reviewed); setNotice(''); setError('')
          return reviewed
        }} />
      </>}
      {error && <div role="alert" className="text-[12.5px] text-danger-fg">{error}{loadFailed && stage === 'choose' && <Button size="sm" className="ml-2" onClick={() => setAttempt((value) => value + 1)}>Retry loading</Button>}</div>}
      {notice && <p role="status" className="text-[12.5px] text-fg-2">{notice}</p>}
    </div>
  </Dialog>
}
