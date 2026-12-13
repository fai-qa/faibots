import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHarness, type Harness } from '../agent/testing/fakes'
import type { VoiceMessage } from '@shared/voice'
import { createVoiceSession, spokenText } from './session'

describe('voice through the normal chat runtime', () => {
  let h: Harness
  let voice: ReturnType<typeof createVoiceSession>
  let message: VoiceMessage
  let focused: boolean
  const synthesize = vi.fn(async () => new ArrayBuffer(16))

  beforeEach(() => {
    h = createHarness()
    focused = true
    synthesize.mockClear()
    const fai = h.bot('fai', { isPrimary: true })
    message = { conversationId: h.runtime.openDm(fai.id).id, text: 'What is new?', readAloud: true, locale: 'en-US' }
    voice = createVoiceSession({ ...h.services, runtime: h.runtime }, () => focused, synthesize)
    const forward = h.services.bus.emit
    h.services.bus.emit = (name, data) => {
      forward(name, data)
      voice.onEvent(name, data)
    }
  })
  afterEach(async () => {
    voice.cancel()
    await h.runtime.shutdown()
    h.cleanup()
  })

  it('routes one plain message to fai and speaks only its confirmed final post', async () => {
    h.engine.otherwise(api => { api.say('Intermediate message'); api.say('Here is **the answer**.') })
    const result = await voice.send(message)
    expect(h.engine.turns).toMatchObject([{ handle: 'fai', newTexts: ['What is new?'] }])
    expect(h.services.store.entries.page(message.conversationId, { limit: 10 }).entries[0]).toMatchObject({
      author: { kind: 'user' }, attachments: [], mentions: [], mentionsEveryone: false
    })
    expect(result.kind).toBe('audio')
    expect(synthesize).toHaveBeenCalledExactlyOnceWith('Here is the answer.', 'en-US', expect.any(AbortSignal))
    await h.send(message.conversationId, 'Typed follow-up')
    expect(synthesize).toHaveBeenCalledTimes(1)
  })

  it('blocks a different bot, an unfocused window and empty text', async () => {
    const other = h.runtime.openDm(h.bot('Peer').id)
    await expect(voice.send({ ...message, conversationId: other.id })).rejects.toThrow()
    await expect(voice.send({ ...message, text: ' ' })).rejects.toThrow()
    focused = false
    await expect(voice.send(message)).rejects.toThrow()
    expect(h.engine.turns).toHaveLength(0)
  })

  it('does not speak after cancellation or while hidden', async () => {
    const result = voice.send(message)
    voice.cancel()
    expect((await result).kind).toBe('cancelled')
    await h.runtime.idle()
    h.engine.otherwise(api => { focused = false; api.say('Private answer') })
    expect((await voice.send(message)).kind).toBe('cancelled')
    expect(synthesize).not.toHaveBeenCalled()
  })

  it('does not read old turns queued ahead of the voice turn', async () => {
    let count = 0
    h.engine.otherwise(api => api.say(++count === 1 ? 'Other message' : 'Correct reply'))
    const earlier = h.send(message.conversationId, 'Unrelated question')
    expect((await voice.send(message)).kind).toBe('audio')
    await earlier
    expect(synthesize).toHaveBeenCalledExactlyOnceWith('Correct reply', 'en-US', expect.any(AbortSignal))
  })

  it('keeps credentials and opted-out replies silent', async () => {
    h.engine.otherwise(api => api.say('Use sk-secret-value.'))
    expect((await voice.send(message)).kind).toBe('private')
    expect((await voice.send({ ...message, readAloud: false })).kind).toBe('sent')
    await h.runtime.idle()
    expect(synthesize).not.toHaveBeenCalled()
  })

  it('keeps a formatted identifier out of speech synthesis even after a complete reply', async () => {
    h.engine.otherwise(api => api.say('Your number is **123**-45-6789.'))
    expect((await voice.send(message)).kind).toBe('private')
    expect(synthesize).not.toHaveBeenCalled()
  })

  it('keeps failed turns silent even if text has already streamed', async () => {
    h.engine.otherwise(api => { api.say('A partial reply'); throw new Error('test failure') })
    expect((await voice.send(message)).kind).toBe('sent')
    expect(synthesize).not.toHaveBeenCalled()
  })

  it('ends the readout wait immediately when the ordinary chat Stop cancels the turn', async () => {
    let release!: () => void
    h.engine.otherwise(async api => {
      api.say('An incomplete answer')
      await new Promise<void>(done => { release = done })
    })
    const result = voice.send(message)
    await vi.waitFor(() => expect(release).toBeDefined())
    h.runtime.stop(message.conversationId)
    try {
      const done = vi.fn()
      void result.then(done)
      await vi.waitFor(() => expect(done).toHaveBeenCalledWith({ kind: 'cancelled' }))
      expect(synthesize).not.toHaveBeenCalled()
    } finally { release() }
  })

  it('ignores unrelated chat notices while waiting for the matching completed reply', async () => {
    h.engine.otherwise(api => {
      const entry = h.services.store.entries.append({
        conversationId: message.conversationId, author: { kind: 'system' }, kind: 'event',
        text: 'Another task has finished.', mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false
      })
      h.services.bus.emit('conv:entry', { entry })
      api.turn.recorder.event('Consulting another specialist.')
      api.say('The requested answer')
    })
    expect((await voice.send(message)).kind).toBe('audio')
    expect(synthesize).toHaveBeenCalledExactlyOnceWith('The requested answer', 'en-US', expect.any(AbortSignal))
  })
})

it('keeps Arabic credential labels and short codes off the speakers', () => {
  for (const value of ['رَمْزُ التَّحَقُّق ١٢٣٤', 'كلمة المـرور سر', 'رقم سري 4321', 'كود الدخول ١٢', 'مفتاح الوصول الخاص بك']) {
    expect(spokenText(value)).toBe('')
  }
  expect(spokenText('لديك ثلاثة مواعيد اليوم.')).toBe('لديك ثلاثة مواعيد اليوم.')
})

it('avoids reading code, links, personal identifiers and long content', () => {
  for (const value of ['```js\nalert(1)\n```', 'https://private.example', 'a@example.org', 'Your PIN is 1357', 'Q4 code: 123456',
    'api_key=private', 'Bearer hidden', 'accessToken=hidden', 'sk-abcdefghijklmnop',
    'رمز التحقق ١٢٣٤٥٦', 'Mixed 1٢٣4५6', '全角１２３４５６']) {
    expect(spokenText(value)).toBe('')
  }
  expect(spokenText('A short sentence. '.repeat(100)).length).toBeLessThanOrEqual(650)
})

it('treats grouped decimal digits as a number without combining numbers separated by words', () => {
  for (const number of ['123-45-6789', '1234 5678 9012 3456', '1234‑5678‑9012‑3456', '١٢٣–٤٥–٦٧٨٩',
    '١٢٣٤\u202f٥٦٧٨\u202f٩٠١٢\u202f٣٤٥٦', '١٢٣٬٤٥٦', '(012) 345.6789', '1 ٢ 3 ४ 5', '12**3**45']) {
    expect(spokenText(number)).toBe('')
  }
  expect(spokenText('There were 12 orders in 2025.')).toBe('There were 12 orders in 2025.')
})

it('keeps a complete final character at the boundary of text without spaces', () => {
  for (const length of [563, 564]) {
    const lead = '界'.repeat(length)
    const excerpt = spokenText(lead + '🌳' + '界'.repeat(100))
    expect(excerpt).toBe(lead + (length === 563 ? '🌳' : '') + '… Read the rest in chat.')
  }
})
