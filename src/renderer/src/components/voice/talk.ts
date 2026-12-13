import { VOICE_SECONDS, type VoiceBridge } from '@shared/voice'
import { openMicrophone, playReply } from './audio'
import type { VoiceOptions } from './VoiceSettings'

type Hold = 'shortcut' | number
type Capture = Awaited<ReturnType<typeof openMicrophone>>
export type VoiceStatus =
  | { phase: 'starting' | 'listening' | 'checking' | 'transcribing' | 'waiting' | 'speaking' }
  | { phase: 'review'; text: string; uncertain: boolean }
  | { phase: 'note'; message: string }

interface Session {
  controller: AbortController
  hold?: Hold
  capture?: Capture
  timer?: ReturnType<typeof setTimeout>
  reviewing?: boolean
  sent?: boolean
}

function available() {
  return !document.hidden && document.hasFocus() && !document.querySelector('[aria-modal="true"]')
}

/** One hold, transcript and reply. An older async result can never take over a newer session. */
export function createTalk(api: VoiceBridge, conversationId: string, options: VoiceOptions, update: (status: VoiceStatus | null) => void) {
  let active: Session | undefined
  let blocked = ''

  function stop(message?: string) {
    if (active) {
      clearTimeout(active.timer)
      active.controller.abort()
      active = undefined
      void api.cancel().catch(() => {})
    }
    update(message ? { phase: 'note', message } : null)
  }

  function current(session: Session) {
    if (session !== active) return false
    if (available()) return true
    stop()
    return false
  }

  async function hold(source: Hold) {
    if (!available() || active?.hold !== undefined || active?.reviewing) return
    if (blocked) return stop(blocked)
    stop()
    const session: Session = { controller: new AbortController(), hold: source }
    active = session
    update({ phase: 'starting' })
    session.timer = setTimeout(() => stop('The microphone took too long to start. Try again.'), 10_000)
    try {
      session.capture = await openMicrophone(session.controller.signal, () => {
        if (current(session)) stop('The microphone disconnected. Check your input device and try again.')
      })
      if (!current(session)) return
      clearTimeout(session.timer)
      session.timer = setTimeout(() => stop('Voice cancelled at 30 seconds. Try a shorter message.'), VOICE_SECONDS * 1000)
      update({ phase: 'listening' })
    } catch (error) {
      if (current(session)) stop(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Allow microphone access for desktop apps in Windows Settings → Privacy & security → Microphone.'
        : 'No microphone available. Check your Windows sound input and try again.')
    }
  }

  async function release(source: Hold) {
    const session = active
    if (!session || session.hold !== source || !current(session)) return
    session.hold = undefined
    clearTimeout(session.timer)
    if (!session.capture) return stop('Hold until Listening appears, then speak.')
    update({ phase: 'transcribing' })
    session.timer = setTimeout(() => stop('Speech took too long. Hold to try again.'), 20_000)
    let samples: ArrayBuffer | null
    try {
      samples = await session.capture.finish()
      session.capture = undefined
    } catch (error) {
      if (current(session)) stop(error instanceof Error && !(error instanceof DOMException)
        ? error.message : 'I couldn’t hear that. Hold a little longer and try again.')
      return
    }
    if (!current(session)) return
    if (samples === null) {
      const quiet = 'I couldn’t hear you. Check your microphone and try again.'
      clearTimeout(session.timer)
      session.timer = setTimeout(() => stop(quiet), 4_000)
      update({ phase: 'checking' })
      const muted = await api.microphoneMuted().catch(() => false)
      if (current(session)) stop(muted === true
        ? 'Your default microphone is muted. Unmute it with the microphone key or in Windows Settings → System → Sound → Input, then try again.'
        : quiet)
      return
    }
    try {
      const result = await api.transcribe(samples, options.locale)
      if (!current(session)) return
      clearTimeout(session.timer)
      const text = result.text.trim()
      if (!text) return stop('No words recognized. Check your microphone and speech language.')
      const uncertain = result.confidence < 0.65
      if (options.autoSend && !uncertain && !blocked) return send(session, text)
      session.reviewing = true
      update({ phase: 'review', text, uncertain })
    } catch {
      if (current(session)) stop('Windows couldn’t transcribe that. Check the language in Voice settings.')
    }
  }

  async function send(session: Session, text: string) {
    if (!current(session) || !text.trim()) return
    if (blocked) return stop(blocked)
    session.reviewing = false
    session.sent = true
    update({ phase: 'waiting' })
    try {
      const reply = await api.send({ text: text.trim(), conversationId, readAloud: options.readAloud, locale: options.locale })
      if (!current(session)) return
      if (reply.kind === 'private') return stop('This reply stays on screen. It may include private details or code.')
      if (reply.kind === 'timeout') return stop('Readout timed out. Follow the reply in chat.')
      if (reply.kind === 'unavailable') return stop('Windows couldn’t read this reply. Check your speech language.')
      if (reply.kind === 'audio') {
        update({ phase: 'speaking' })
        try { await playReply(reply.samples, session.controller.signal) }
        catch { if (current(session)) stop('Check your Windows audio output. You can still read the reply.') }
      }
      if (current(session)) stop()
    } catch {
      if (current(session)) stop('Couldn’t confirm the send. Check this chat before trying again.')
    }
  }

  return {
    hold, release, stop,
    confirm(text: string) { if (active?.reviewing) void send(active, text) },
    setBlocked(reason: string) {
      blocked = reason
      if (blocked && active && !active.sent) stop(blocked)
    },
    cancelHold(source: Hold) { if (active?.hold === source) stop() },
    get active() { return !!active }
  }
}
