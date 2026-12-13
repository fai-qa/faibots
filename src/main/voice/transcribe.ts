import { execFile } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { VOICE_RATE, VOICE_SECONDS, VOICE_TEXT_LIMIT, type Transcript, type TranscriptionOptions } from '@shared/voice'
import { VoiceModelError, type VoiceModels } from './models'

const config = z.object({
  engine: z.enum(['local', 'openai']),
  model: z.enum(['fast', 'accurate']),
  language: z.enum(['auto', 'en', 'ar'])
}).strict()
const text = z.string().trim().max(VOICE_TEXT_LIMIT)
const localResult = z.object({ text, confidence: z.number().min(0).max(1) })
const fail = (error: NonNullable<Transcript['error']>): Transcript => ({ text: '', confidence: 0, error })

// The production module lives at resources/app.asar/out/main/index.js. Never
// look for an executable on PATH, in the working directory or next to a model.
export function runtimeDir(mainFile: string) {
  const root = resolve(dirname(mainFile), '../..')
  return root.endsWith('.asar')
    ? join(dirname(root), 'voice')
    : join(root, 'node_modules', '.cache', 'faibots-whisper', 'runtime')
}
let optimized: boolean | undefined

function runNative(binary: string, args: string[], signal: AbortSignal, samples?: ArrayBuffer): Promise<unknown> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const fail = () => reject(new Error('Local transcription unavailable.'))
    const child = execFile(binary, args, {
      signal, cwd: dirname(binary), windowsHide: true, maxBuffer: 64 * 1024,
      env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR },
      encoding: 'utf8', timeout: samples ? 120_000 : 5_000
    }, (error, output) => {
      if (error || signal.aborted) return fail()
      try { resolve(JSON.parse(output)) } catch { fail() }
    })
    child.stdin?.on('error', fail)
    child.stdin?.end(samples ? Buffer.from(samples) : undefined)
  })
}

export async function recognizeLocal(path: string, language: TranscriptionOptions['language'], samples: ArrayBuffer,
  signal: AbortSignal, dir = runtimeDir(fileURLToPath(import.meta.url))) {
  const baseline = join(dir, 'faibots-whisper.exe')
  if (optimized === undefined) {
    const cpu = await runNative(baseline, ['--cpu'], signal)
    optimized = z.object({ avx2: z.boolean() }).parse(cpu).avx2
  }
  const binary = optimized ? join(dir, 'faibots-whisper-avx2.exe') : baseline
  return localResult.parse(await runNative(binary, [path, language], signal, samples))
}

// A PCM WAV, built only in memory. The browser never sees a saved key and the
// transcription service never receives a chat, filename, model path or reply.
function wave(samples: ArrayBuffer) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(samples.byteLength + 36, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(VOICE_RATE, 24)
  header.writeUInt32LE(VOICE_RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(samples.byteLength, 40)
  return new Blob([header, samples], { type: 'audio/wav' })
}

async function cloud(samples: ArrayBuffer, language: TranscriptionOptions['language'], key: string, signal: AbortSignal) {
  const body = new FormData()
  body.set('file', wave(samples), 'speech.wav')
  body.set('model', 'gpt-transcribe')
  for (const code of language === 'auto' ? ['en', 'ar'] : [language]) body.append('languages[]', code)
  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST', redirect: 'error', signal, headers: { Authorization: 'Bearer ' + key }, body
  }).catch(() => null)
  if (!response) return fail('network')
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {})
    if (response.status === 401 || response.status === 403) return fail('key')
    return fail(response.status === 429 ? 'quota' : 'service')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > 64 * 1024) { void reader.cancel().catch(() => {}); return fail('service') }
    chunks.push(value)
  }
  const result = z.object({ text }).parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  // gpt-transcribe does not return a calibrated confidence. Require review.
  return { text: result.text, confidence: 0 }
}

export async function transcribe(samples: ArrayBuffer, options: TranscriptionOptions, cancel: AbortSignal,
  models: Pick<VoiceModels, 'readyPath'>, getKey: () => string | undefined): Promise<Transcript> {
  const { engine, model, language } = config.parse(options)
  if (!(samples instanceof ArrayBuffer) || samples.byteLength % 2 || samples.byteLength < VOICE_RATE / 2 ||
      samples.byteLength > VOICE_RATE * VOICE_SECONDS * 2) throw new Error('Invalid recording.')
  const deadline = AbortSignal.timeout(engine === 'local' ? 120_000 : 45_000)
  const signal = AbortSignal.any([cancel, deadline])
  cancel.throwIfAborted()
  try {
    if (engine === 'openai') {
      const key = getKey()
      if (!key) return fail('key')
      const result = await cloud(samples, language, key, signal)
      signal.throwIfAborted()
      return result
    }
    const path = await models.readyPath(model, signal)
    const result = await recognizeLocal(path, language, samples, signal)
    signal.throwIfAborted()
    return result
  } catch (error) {
    cancel.throwIfAborted()
    if (deadline.aborted) return fail('timeout')
    if (error instanceof VoiceModelError) return fail('model')
    return fail(engine === 'local' ? 'runtime' : 'service')
  }
}
