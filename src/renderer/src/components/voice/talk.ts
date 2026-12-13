import { VOICE_RATE, VOICE_SECONDS, type Transcript, type VoiceBridge } from '@shared/voice'
import { openMicrophone, playReply } from './audio'
import type { VoiceOptions } from './VoiceSettings'

type Hold = 'shortcut' | number
type Capture = Awaited<ReturnType<typeof openMicrophone>>
export type VoiceStatus =
  | { phase: 'starting' | 'checking' | 'transcribing' | 'waiting' | 'speaking' }
  | { phase: 'listening'; level: number }
  | { phase: 'review'; text: string; uncertain: boolean }
  | { phase: 'note'; message: string }

const errors: Record<NonNullable<Transcript['error']>, string> = {
  model: 'Whisper needs a model. Open Voice settings to download one or choose an installed model.',
  key: 'Check your OpenAI API key in Voice settings or switch to Local Whisper.',
  quota: 'Check your OpenAI API usage limits and billing or switch to Local Whisper.',
  network: 'Couldn’t reach OpenAI. Check your connection or switch to Local Whisper.',
  service: 'OpenAI couldn’t transcribe this message. Try again or switch to Local Whisper.',
  runtime: 'Local Whisper couldn’t start. Restart faibots and try again.',
  timeout: 'Speech took too long. Try a shorter message.'
}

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
      }, level => {
        if (current(session) && session.hold !== undefined) update({ phase: 'listening', level })
      })
      if (!current(session)) return
      clearTimeout(session.timer)
      session.timer = setTimeout(() => stop('Voice cancelled at 30 seconds. Try a shorter message.'), VOICE_SECONDS * 1000)
      update({ phase: 'listening', level: 0 })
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
      clearTimeout(session.timer)
      // Give CPU transcription its full two minutes plus time for the IPC round-trip.
      session.timer = setTimeout(() => stop(errors.timeout), 125_000)
      const { engine, model, language } = options
      const result = await api.transcribe(samples, { engine, model, language })
      if (!current(session)) return
      clearTimeout(session.timer)
      if (result.error) return stop(errors[result.error])
      const text = result.text.trim()
      if (!text) return stop('No words recognized. Check your microphone and speech language.')
      const short = samples.byteLength < VOICE_RATE * Int16Array.BYTES_PER_ELEMENT
      const uncertain = short || !Number.isFinite(result.confidence) || result.confidence < 0.65 || result.confidence > 1
      if (engine === 'local' && options.autoSend && !uncertain && !blocked) return send(session, text)
      session.reviewing = true
      update({ phase: 'review', text, uncertain })
    } catch {
      if (current(session)) stop('Couldn’t transcribe that. Check the language in Voice settings.')
    }
  }

  async function send(session: Session, text: string) {
    if (!current(session) || !text.trim()) return
    if (blocked) return stop(blocked)
    session.reviewing = false
    session.sent = true
    update({ phase: 'waiting' })
    try {
      const reply = await api.send({ text: text.trim(), conversationId, readAloud: options.readAloud, locale: options.language })
      if (!current(session)) return
      if (reply.kind === 'private') return stop('This reply stays on screen. It may include private details or code.')
      if (reply.kind === 'timeout') return stop('Readout timed out. Follow the reply in chat.')
      if (reply.kind === 'unavailable') return stop('Windows couldn’t read this reply aloud. Read the reply in chat or add a Windows voice for the reply’s language.')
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
