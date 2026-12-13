import { join, resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { VOICE_RATE, VOICE_SECONDS, type TranscriptionOptions } from '@shared/voice'
import { VoiceModelError } from './models'
import { runtimeDir, transcribe } from './transcribe'

const samples = new Int16Array(VOICE_RATE).fill(-350).buffer
const options: TranscriptionOptions = { engine: 'openai', model: 'fast', language: 'auto' }

function fixture() {
  const controller = new AbortController()
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  const getKey = vi.fn<() => string | undefined>(() => 'fake-user-key')
  const models = { readyPath: vi.fn().mockRejectedValue(new VoiceModelError('missing')) }
  const run = (settings = options, audio = samples) => transcribe(audio, settings, controller.signal, models, getKey)
  return { controller, fetch, getKey, models, run }
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('resolves the bundled helper outside the application archive, independently of PATH', () => {
  const root = resolve('path with spaces', 'صوت')
  expect(runtimeDir(join(root, 'resources/app.asar/out/main/index.js'))).toBe(join(root, 'resources/voice'))
  expect(runtimeDir(join(root, 'out/main/index.js'))).toBe(join(root, 'node_modules/.cache/faibots-whisper/runtime'))
})

it('never reads a key or falls back to cloud for a missing or damaged local model', async () => {
  const { fetch, getKey, models, run } = fixture()
  await expect(run({ ...options, engine: 'local', model: 'accurate' })).resolves.toMatchObject({ error: 'model' })
  expect(models.readyPath).toHaveBeenCalledWith('accurate', expect.any(AbortSignal))
  models.readyPath.mockRejectedValueOnce(new VoiceModelError('integrity'))
  await expect(run({ ...options, engine: 'local' })).resolves.toMatchObject({ error: 'model' })
  expect(fetch).not.toHaveBeenCalled()
  expect(getKey).not.toHaveBeenCalled()
})

it('accepts only bounded whole PCM samples and known settings', async () => {
  const { fetch, getKey, run } = fixture()
  for (const length of [0, 7998, 8001, VOICE_RATE * VOICE_SECONDS * 2 + 2]) {
    await expect(run(options, new ArrayBuffer(length))).rejects.toThrow('Invalid recording')
  }
  for (const extra of [{ path: 'test' }, { engine: 'unknown' }, { language: 'fr' }, { model: 'anything' }]) {
    await expect(run({ ...options, ...extra } as TranscriptionOptions)).rejects.toThrow()
  }
  expect(fetch).not.toHaveBeenCalled()
  expect(getKey).not.toHaveBeenCalled()
})

it.each(['auto', 'en', 'ar'] as const)('sends just the WAV and OpenAI language hints for %s, then requires review', async language => {
  const { fetch, models, run } = fixture()
  fetch.mockResolvedValue(Response.json({ text: '  أهلاً hello ', languages: [{ code: 'ar' }] }))
  await expect(run({ ...options, language })).resolves.toEqual({ text: 'أهلاً hello', confidence: 0 })
  expect(models.readyPath).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(1)
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe('https://api.openai.com/v1/audio/transcriptions')
  expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer fake-user-key' }, redirect: 'error' })
  const form = init!.body as FormData
  expect([...new Set(form.keys())]).toEqual(['file', 'model', 'languages[]'])
  expect(form.get('model')).toBe('gpt-transcribe')
  expect(form.getAll('languages[]')).toEqual(language === 'auto' ? ['en', 'ar'] : [language])
  const file = form.get('file') as File
  expect(file.name).toBe('speech.wav')
  expect(file.type).toBe('audio/wav')
  const wav = Buffer.from(await file.arrayBuffer())
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8)
  expect(wav.toString('ascii', 8, 16)).toBe('WAVEfmt ')
  expect(wav.readUInt16LE(20)).toBe(1)
  expect(wav.readUInt16LE(22)).toBe(1)
  expect(wav.readUInt32LE(24)).toBe(16000)
  expect(wav.readUInt16LE(34)).toBe(16)
  expect(wav.readUInt32LE(40)).toBe(samples.byteLength)
  expect(wav.subarray(44).equals(Buffer.from(samples))).toBe(true)
})

it('does not attempt a request without a separate user-provided key', async () => {
  const { fetch, getKey, run } = fixture()
  getKey.mockReturnValue(undefined)
  await expect(run()).resolves.toMatchObject({ error: 'key' })
  expect(fetch).not.toHaveBeenCalled()
})

it.each([[401, 'key'], [403, 'key'], [429, 'quota'], [500, 'service']] as const)(
  'does not echo private service errors or retry audio on HTTP %i', async (status, error) => {
    const { fetch, run } = fixture()
    fetch.mockResolvedValue(new Response('private information', { status }))
    await expect(run()).resolves.toEqual({ error, text: '', confidence: 0 })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

it('handles connection errors, oversized or malformed replies without repeating uploads', async () => {
  const { fetch, run } = fixture()
  fetch.mockRejectedValueOnce(new Error('private network context'))
    .mockResolvedValueOnce(new Response('invalid'))
    .mockResolvedValueOnce(Response.json({ text: 'a'.repeat(2001) }))
    .mockResolvedValueOnce(Response.json({ text: 'test', extra: 'a'.repeat(65536) }))
  for (const error of ['network', 'service', 'service', 'service']) {
    await expect(run()).resolves.toEqual({ error, text: '', confidence: 0 })
  }
  expect(fetch).toHaveBeenCalledTimes(4)
})

it('discards late cloud replies after cancellation or the deadline', async () => {
  const { controller, fetch, run } = fixture()
  const deadline = new AbortController()
  const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal)
  fetch.mockImplementation(async () => Response.json({ text: 'late' }))
  const first = run()
  deadline.abort()
  await expect(first).resolves.toMatchObject({ error: 'timeout' })
  expect(timer).toHaveBeenCalledWith(45000)
  const second = run()
  controller.abort()
  await expect(second).rejects.toThrow()
  expect(fetch.mock.calls[1]![1]!.signal?.aborted).toBe(true)
  await expect(run()).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(2)
})
