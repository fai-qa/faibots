import { randomUUID } from 'node:crypto'
import type { EventMap } from '@shared/ipc'
import { VOICE_TEXT_LIMIT, type VoiceMessage, type VoiceReply } from '@shared/voice'
import { isProjectHistory } from '../agent/history'
import type { EventBus, Services } from '../contracts'
import { MAIN_BOT_NAME } from '../store/bots'
import { windowsSpeech } from './windows-speech'

// Conservative, bounded readout. Formatted code, addresses and possible secrets stay on screen.
export function spokenText(value: string): string {
  if (value.length > 16_000 || /[`<>@]|https?:|www\.|\b[A-Z]:\\|[a-z\p{Nd}_-]{28}/iu.test(value) ||
      /\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)|\b(?:bearer|password|passcode|pin|otp|credentials?|confidential)\b/i.test(value) ||
      /\b(?:(?:client|access|refresh)?[_ -]?(?:secret|token)s?|verification code|api[_ -]?key|private key|recovery phrase)\b/i.test(value)) return ''
  const plain = value.replace(/[*_#~|]/g, '').replace(/\s+/g, ' ').trim()
  // A short PIN can be only four digits. Check Arabic credential labels even
  // with vowel marks, stretched letters or invisible direction controls.
  const labels = plain.normalize('NFKC').replace(/[\p{M}\p{Cf}ـ]/gu, '')
  if (/كلم[ةه] (?:ال)?(?:مرور|سر)|(?:ال)?(?:رمز|كود|رقم) (?:ال)?(?:تحقق|تأكيد|دخول|سري|مصادقة|أمان)|مفتاح (?:ال)?(?:وصول|واجهة|خاص)|بيانات (?:تسجيل )?الدخول/u.test(labels)) return ''
  // Count five decimal digits even across grouping punctuation, spaces and direction marks.
  if (/\p{Nd}(?:[\s\p{P}\p{Cf}−]*\p{Nd}){4}/u.test(plain)) return ''
  if (plain.length <= 600) return plain
  const start = plain.slice(0, 565).replace(/[\uD800-\uDBFF]$/, '')
  const cut = Math.max(start.lastIndexOf('. '), start.lastIndexOf('! '), start.lastIndexOf('? '))
  const space = start.lastIndexOf(' ')
  const excerpt = cut > 100 ? start.slice(0, cut + 1) : (space < 0 ? start : start.slice(0, space)) + '…'
  return excerpt + ' Read the rest in chat.'
}

type VoiceServices = Pick<Services, 'store' | 'secrets' | 'runtime'>

/** Bind a single spoken response to one user entry in fai's direct chat. No history replay. */
export function createVoiceSession(
  { store, secrets, runtime }: VoiceServices, focused: () => boolean,
  synthesize = windowsSpeech.synthesize
) {
  let active: AbortController | undefined
  let listen: EventBus['emit'] | undefined
  function cancel() {
    active?.abort()
    active = undefined
    listen = undefined
  }

  function start() {
    cancel()
    if (!focused()) throw new Error('Open fai to use voice.')
    active = new AbortController()
    return active.signal
  }

  async function send(message: VoiceMessage): Promise<VoiceReply> {
    const { conversationId, text, locale, readAloud } = message
    const chat = typeof conversationId === 'string' && store.conversations.get(conversationId)
    const bot = chat && chat.kind === 'dm' && chat.botIds.length === 1 && store.bots.get(chat.botIds[0]!)
    if (!bot || !bot.isPrimary || bot.name !== MAIN_BOT_NAME ||
        typeof text !== 'string' || !text.trim() || text.length > VOICE_TEXT_LIMIT ||
        typeof locale !== 'string' || locale.length > 32 || typeof readAloud !== 'boolean') {
      throw new Error('Open a direct chat with fai to use voice.')
    }
    const signal = start()
    const clientNonce = randomUUID()
    const request = { conversationId, text: text.trim(), clientNonce, mentions: [], mentionsEveryone: false, attachmentPaths: [] }
    // Register before dispatch so even a very fast local turn cannot outrun the listener.
    let onDirectTurnEnd: ((cancelled: boolean) => void) | undefined
    const reply = new Promise<VoiceReply>(resolve => {
      if (!readAloud) return resolve({ kind: 'sent' })
      let speaking = false
      const timeout = setTimeout(() => finish({ kind: 'timeout' }), 120_000)
      const abort = () => finish({ kind: 'cancelled' })
      function finish(result: VoiceReply) {
        clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
        if (active?.signal === signal) listen = undefined
        resolve(result)
      }
      signal.addEventListener('abort', abort, { once: true })
      onDirectTurnEnd = cancelled => {
        if (active?.signal !== signal) return
        if (cancelled) cancel()
        else if (!speaking) finish({ kind: 'sent' })
      }
      listen = (channel, payload) => {
        if (channel === 'conv:entry') {
          const { entry } = payload as EventMap['conv:entry']
          if (entry.conversationId !== conversationId) return
          // A newer user message supersedes this response. Notices may belong to unrelated work.
          if (entry.author.kind === 'user' && entry.clientNonce !== clientNonce) cancel()
        }
        if (channel !== 'turn:replied' || speaking) return
        const event = payload as EventMap['turn:replied']
        if (event.conversationId !== conversationId || event.botId !== bot.id || event.triggerEntryId) return
        const entry = store.entries.get(event.entryId)
        if (!entry?.replyToId || entry.conversationId !== conversationId || entry.kind !== 'message' ||
            entry.isStreaming || entry.author.kind !== 'bot' || entry.author.botId !== bot.id) return
        const user = store.entries.get(entry.replyToId)
        if (user?.author.kind !== 'user' || user.clientNonce !== clientNonce || user.conversationId !== conversationId) return
        if (!focused()) return cancel()
        if (isProjectHistory(user) || isProjectHistory(entry) || entry.trigger || entry.meta?.userQuestion ||
            entry.attachments.length || secrets.redact(entry.text) !== entry.text) return finish({ kind: 'private' })
        const speech = spokenText(entry.text)
        if (!speech) return finish({ kind: 'private' })
        speaking = true
        void synthesize(speech, locale, signal).then(
          samples => finish(focused() ? { kind: 'audio', samples } : { kind: 'cancelled' }),
          () => finish({ kind: 'unavailable' })
        )
      }
    })
    try {
      await runtime.send(request, onDirectTurnEnd)
      return await reply
    } catch {
      if (active?.signal === signal) cancel()
      throw new Error('Could not send to fai.')
    }
  }

  const onEvent: EventBus['emit'] = (channel, payload) => {
    // Speech is optional and must never break the turn delivering the written answer.
    try { listen?.(channel, payload) } catch { cancel() }
  }
  return { send, cancel, start, onEvent }
}
