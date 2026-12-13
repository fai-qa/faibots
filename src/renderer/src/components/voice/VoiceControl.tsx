import { AudioLines, ChevronDown, Mic, Send, Square, Volume2, X } from 'lucide-react'
import { useLayoutEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { VOICE_SECONDS, VOICE_TEXT_LIMIT, type VoiceBridge } from '@shared/voice'
import { Button, IconButton } from '../ui/Button'
import { TextArea } from '../ui/Field'
import { createTalk, type VoiceStatus } from './talk'
import { getOptions, VoiceSettings } from './VoiceSettings'

interface VoiceProps {
  api: VoiceBridge
  host: HTMLElement | null
  conversationId: string
  blocked: string
}

export function VoiceControl({ api, conversationId, blocked, host }: VoiceProps) {
  const [options, setOptions] = useState(getOptions)
  const [settings, setSettings] = useState(false)
  const [status, setStatus] = useState<VoiceStatus | null>(null)
  const talk = useMemo(() => options && createTalk(api, conversationId, options, setStatus), [api, conversationId, options])
  useLayoutEffect(() => { talk?.setBlocked(blocked) }, [blocked, talk])

  useLayoutEffect(() => {
    if (!talk || !options || settings) return
    const ctrl = options.shortcut === 'Ctrl+Space'
    const key = ctrl ? 'Space' : 'F8'
    const cancel = () => talk.stop()
    // The status host is a direct child of the composer. Allow unclaimed page focus too
    // (e.g. after the settings button is replaced), but never another pane or editor.
    const inComposer = (target: EventTarget | null) =>
      target === document.body || (target instanceof Element && host?.parentNode?.contains(target))
    let held = false
    const down = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && talk.active) {
        event.preventDefault()
        event.stopPropagation()
        cancel()
        return
      }
      if (!event.isTrusted || !inComposer(event.target) || event.isComposing || event.code !== key || event.altKey || event.shiftKey ||
          event.metaKey || event.ctrlKey !== ctrl || document.querySelector('[aria-modal="true"]')) return
      event.preventDefault()
      if (event.repeat || held) return
      held = true
      void talk.hold('shortcut')
    }
    const up = (event: KeyboardEvent) => {
      if (!held || !(event.code === key || ctrl && event.key === 'Control')) return
      held = false
      void talk.release('shortcut')
    }
    const leave = () => { held = false; cancel() }
    const onFocus = (event: FocusEvent) => {
      if (!inComposer(event.target) || document.querySelector('[aria-modal="true"]')) leave()
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', leave)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', leave)
    document.addEventListener('focusin', onFocus)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', leave)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', leave)
      document.removeEventListener('focusin', onFocus)
      cancel()
    }
  }, [talk, options, settings, host])

  const listening = status?.phase === 'listening'
  const cloud = options?.engine === 'openai'
  const release = !cloud && options?.autoSend ? 'Release to send' : 'Release to review'
  const privacy = cloud ? 'OpenAI transcribes your audio on release. API charges may apply.' : 'Local Whisper transcribes audio on this device.'
  return <>
    {talk && options ? <div className="flex shrink-0 items-center rounded-pill bg-accent/10 text-accent-fg">
      <button type="button" aria-label="Hold to talk" aria-keyshortcuts={options.shortcut === 'F8' ? 'F8' : 'Control+Space'}
        aria-description={privacy}
        title={blocked || 'Hold to talk (' + options.shortcut + '). ' + release + '. ' + privacy}
        className="flex h-8 touch-none select-none items-center gap-1.5 rounded-pill px-2.5 text-[11px] font-medium hover:bg-accent/10"
        onPointerDown={event => {
          if (!event.isTrusted || event.button !== 0 || !event.isPrimary) return
          event.currentTarget.setPointerCapture(event.pointerId)
          void talk.hold(event.pointerId)
        }}
        onPointerUp={event => void talk.release(event.pointerId)}
        onPointerCancel={event => talk.cancelHold(event.pointerId)}
        onLostPointerCapture={event => talk.cancelHold(event.pointerId)}
        onClick={event => { if (event.detail === 0) setSettings(true) }}>
        <Mic size={16} className={listening ? 'text-danger-fg' : ''} />
        {cloud && <span>OpenAI</span>}
        <span className="hidden xl:inline">{options.shortcut}</span>
      </button>
      <IconButton icon={ChevronDown} size="sm" label="Voice settings" className="text-accent-fg" onClick={() => setSettings(true)} />
    </div> : <IconButton icon={Mic} label="Talk to fai" onClick={() => setSettings(true)} />}
    {settings && <VoiceSettings api={api} current={options} close={() => setSettings(false)} apply={setOptions} />}
    {status && talk && host && createPortal(<div className="mb-2 rounded-card border border-line bg-elevated p-3">
      {status.phase === 'review'
        ? <Review text={status.text} uncertain={status.uncertain} send={talk.confirm} cancel={() => talk.stop()} />
        : <div className="flex items-center gap-2.5">
          {status.phase === 'speaking' ? <Volume2 size={17} className="shrink-0 text-accent-fg" /> :
            <AudioLines size={17} className={listening ? 'shrink-0 text-danger-fg' : 'shrink-0 text-fg-3'} />}
          <div role="status" className="min-w-0 flex-1 text-[12.5px] text-fg-2">
            {status.phase === 'note' ? status.message : status.phase === 'starting' ? 'Opening microphone…' :
              status.phase === 'listening' ? <><strong className="text-danger-fg">Listening</strong> · {cloud && 'OpenAI · '}{release} · <Timer /></> :
              status.phase === 'checking' ? 'Checking microphone…' :
              status.phase === 'transcribing' ? cloud ? 'OpenAI is transcribing…' : 'Turning speech into text…' :
              status.phase === 'speaking' ? 'fai is speaking' : 'Waiting for fai…'}
          </div>
          {status.phase === 'listening' &&
            <div role="meter" aria-label="Microphone level" aria-valuenow={status.level} aria-valuemin={0} aria-valuemax={100}
              className="h-1.5 w-16 shrink-0 overflow-hidden rounded-pill bg-line-strong">
              <div className="h-full rounded-pill bg-accent" style={{ width: status.level + '%' }} />
            </div>}
          {status.phase === 'note' ? <IconButton icon={X} label="Dismiss voice message" onClick={() => talk.stop()} /> :
            <Button size="sm" variant="ghost" icon={Square} onClick={() => talk.stop()}>
              {status.phase === 'waiting' || status.phase === 'speaking' ? 'Stop readout' : 'Cancel'} · Esc
            </Button>}
        </div>}
    </div>, host)}
  </>
}

function Timer() {
  const [seconds, setSeconds] = useState(0)
  useLayoutEffect(() => {
    const timer = setInterval(() => setSeconds(value => value + 1), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span aria-hidden="true" className="tabular-nums">{seconds}s / {VOICE_SECONDS}s</span>
}

function Review({ text, uncertain, send, cancel }: {
  text: string
  uncertain: boolean
  send: (text: string) => void
  cancel: () => void
}) {
  const [value, setValue] = useState(text)
  return <>
    <div role="status" data-voice-review className="mb-2 text-[12.5px] font-medium text-fg">
      {uncertain ? 'Check the message before sending. Some words may be wrong.' : 'Review your message to fai'}
    </div>
    <TextArea autoFocus rows={2} dir="auto" aria-label="Voice message" maxLength={VOICE_TEXT_LIMIT}
      value={value} onChange={e => setValue(e.target.value)} onKeyDown={e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
          e.preventDefault()
          send(value)
        }
      }} />
    <div className="mt-2 flex justify-end gap-2">
      <Button size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
      <Button size="sm" variant="primary" icon={Send} disabled={!value.trim()} onClick={() => send(value)}>Send to fai</Button>
    </div>
  </>
}
