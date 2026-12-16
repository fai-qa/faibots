import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, Send, X } from 'lucide-react'
import { Button, IconButton } from '../components/ui/Button'
import { bubbleStyle } from '../components/chat/bubble-style'
import { FaiAvatar } from '../components/avatar/fai/FaiAvatar'
import type { CompanionBridge, CompanionChat } from '@shared/activity-companion'

export function MiniChat({ chat, api, dismissLabel, onComposing }: {
  chat: CompanionChat; api: CompanionBridge; dismissLabel: string; onComposing: (value: boolean) => void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const draft = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const nonce = useRef('')
  const question = [...chat.messages].reverse().find(m => m.question?.status === 'pending')?.question
  const end = chat.messages.at(-1)
  const composing = busy || !!text
  useEffect(() => {
    onComposing(composing)
    return () => onComposing(false)
  }, [composing,onComposing])
  useEffect(() => { draft.current?.focus() }, [chat.key,question?.id])
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight }, [end?.id,end?.text,question?.id,chat.fullReview])

  async function submit(value: string | null) {
    if (busy || (value !== null && !value.trim())) return
    setBusy(true); setError('')
    try {
      if (question) await api.respond(chat.key,question.id,value)
      else if (value !== null) {
        if (!nonce.current) nonce.current = crypto.randomUUID()
        await api.send(chat.key,value,nonce.current)
      }
      nonce.current = ''; setText('')
    } catch { setError('This message could not be sent. Check the chat and try again.') }
    finally { setBusy(false) }
  }
  return <section className="mini-chat" aria-label={(chat.draft ? 'New compact chat with ' : 'Compact chat with ')+chat.title} onKeyDown={e => {
    if (e.key === 'Escape') { e.preventDefault(); void api.back() }
  }}>
    <header className="mini-head">
      <IconButton size="sm" icon={ArrowLeft} label="Back to fai" title="Back to fai (Esc)" onClick={()=>void api.back()} />
      <h1>{chat.draft ? 'New chat' : chat.title}</h1>
      {!chat.draft && <Button size="sm" variant="ghost" className="full-chat" onClick={()=>void api.full(chat.key)}>Open full chat <ArrowUpRight size={13}/></Button>}
      {chat.draft
        ? <IconButton size="sm" icon={X} label="Cancel new chat" onClick={()=>void api.back()} />
        : <IconButton size="sm" icon={X} label={dismissLabel} onClick={()=>void api.dismiss(chat.key)} />}
    </header>
    <div className="mini-log" role="log" aria-label="Recent messages" aria-live="polite" ref={log}>
      {chat.draft ? <div className="mini-welcome">
        <FaiAvatar size={48} state="idle" title="fai" />
        <strong>Chat with fai</strong>
        <span>Send a message to start a new conversation.</span>
      </div> : !chat.messages.length && <p className="mini-empty">Messages from this chat appear here.</p>}
      {chat.messages.map(message => <div key={message.id} className={'mini-message '+message.who}>
        <span>{message.name}</span><p className={bubbleStyle(message.who === 'self')}>{message.text}</p>
        {message.question?.status === 'pending' && <small>Waiting for your answer</small>}
        {message.question?.status === 'dismissed' && <small>Dismissed</small>}
        {message.question?.status === 'interrupted' && <small>Turn ended without an answer</small>}
      </div>)}
    </div>
    {chat.fullReview && <div className="review-link"><span>Review this request in the full chat.</span><Button size="sm" onClick={()=>void api.full(chat.key)}>Open full chat</Button></div>}
    {(!chat.fullReview || question) && <form className="mini-compose" onSubmit={e=>{e.preventDefault();void submit(text)}}>
      {question && <div className="mini-options">{question.options.map(o=><Button size="sm" key={o} disabled={busy} onClick={()=>void submit(o)}>{o}</Button>)}
        <Button size="sm" variant="ghost" className="skip" disabled={busy} onClick={()=>void submit(null)}>Dismiss question</Button>
      </div>}
      <div className="compose-line">
        <textarea ref={draft} rows={2} disabled={busy} aria-label={question ? 'Your answer' : 'Message '+chat.title}
          placeholder={question ? 'Type your answer…' : 'Message '+chat.title+'…'} value={text} maxLength={4000}
          onChange={e=>{nonce.current='';setText(e.target.value)}} onKeyDown={e=>{
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault();void submit(text) }
          }}/>
        <Button size="sm" type="submit" variant="primary" className="w-8 px-0" disabled={!text.trim()||busy} aria-label={question?'Send answer':'Send message'} title={question?'Send answer':'Send message'}><Send size={15}/></Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>}
  </section>
}
