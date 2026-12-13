import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, open, rename, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { MODEL_BYTES, type WhisperModel } from '@shared/voice'

// Multilingual models, pinned to the SHA-256 LFS pointers at this exact upstream revision.
const origin = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/'
const files = {
  fast: { name: 'ggml-base.bin', sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe' },
  accurate: { name: 'ggml-small.bin', sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b' }
}
const messages = {
  missing: 'Download this speech model before using it.',
  invalid: 'Choose a supported speech model.',
  cancelled: 'Speech model download cancelled.',
  busy: 'This speech model is already downloading.',
  disk: 'Check free space and write access, then try again.',
  network: 'Could not download the speech model. Check your connection and try again.',
  timeout: 'The speech model download timed out. Check your connection and try again.',
  integrity: 'The speech model did not pass verification. Download it again.'
}

export class VoiceModelError extends Error {
  readonly code: keyof typeof messages
  constructor(code: keyof typeof messages) {
    super(messages[code])
    this.name = 'VoiceModelError'
    this.code = code
  }
}

const diskError = () => { throw new VoiceModelError('disk') }
type Progress = (downloaded: number, total: number) => void
const downloading = new Set<string>()

function check(model: WhisperModel, signal: AbortSignal) {
  if (model !== 'fast' && model !== 'accurate') throw new VoiceModelError('invalid')
  if (signal.aborted) throw new VoiceModelError('cancelled')
}

function trusted(url: URL) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    (url.hostname === 'huggingface.co' || url.hostname.endsWith('.cdn.hf.co') ||
      url.hostname === 'cas-bridge.xethub.hf.co' || url.hostname === 'cdn-lfs.huggingface.co')
}

async function request(model: WhisperModel, signal: AbortSignal) {
  let url = new URL(origin + files[model].name)
  for (let redirects = 0; redirects <= 5 && trusted(url); redirects++) {
    const response = await fetch(url, {
      signal, redirect: 'manual', credentials: 'omit', cache: 'no-store',
      referrerPolicy: 'no-referrer', headers: { 'Accept-Encoding': 'identity' }
    })
    if (response.status === 200 && response.body) {
      const length = response.headers.get('content-length')
      if (length === null || length === String(MODEL_BYTES[model])) return response.body
      void response.body.cancel().catch(() => {})
      throw new VoiceModelError('integrity')
    }
    void response.body?.cancel().catch(() => {})
    const next = response.headers.get('location')
    if (!next || ![301, 302, 303, 307, 308].includes(response.status)) break
    url = new URL(next, url)
  }
  throw new VoiceModelError('network')
}

async function transfer(model: WhisperModel, partial: string, cancel: AbortSignal, progress: Progress) {
  const file = await open(partial, 'wx', 0o600).catch(diskError)
  const timeout = new AbortController()
  const signal = AbortSignal.any([cancel, timeout.signal])
  const idle = setTimeout(() => timeout.abort(), 30_000)
  const deadline = setTimeout(() => timeout.abort(), 30 * 60_000)
  try {
    const total = MODEL_BYTES[model]
    let received = 0, lastUpdate = 0
    progress(0, total)
    const body = await request(model, signal)
    for await (const chunk of Readable.fromWeb(body, { signal })) {
      idle.refresh()
      received += chunk.length
      if (received > total) throw new VoiceModelError('integrity')
      await file.writeFile(chunk).catch(diskError)
      if (received < total && Date.now() - lastUpdate > 100) {
        progress(received, total)
        lastUpdate = Date.now()
      }
    }
    if (received !== total) throw new VoiceModelError('integrity')
    await file.sync().catch(diskError)
    signal.throwIfAborted()
  } catch (error) {
    if (cancel.aborted) throw new VoiceModelError('cancelled')
    if (timeout.signal.aborted) throw new VoiceModelError('timeout')
    if (error instanceof VoiceModelError) throw error
    throw new VoiceModelError('network')
  } finally {
    clearTimeout(idle)
    clearTimeout(deadline)
    await file.close().catch(diskError)
  }
}

export class VoiceModels {
  private readonly dir: string
  constructor(userData: string) {
    this.dir = join(userData, 'voice-models')
  }

  async installed(model: WhisperModel, signal: AbortSignal): Promise<boolean> {
    try {
      await this.readyPath(model, signal)
      return true
    } catch (error) {
      if (error instanceof VoiceModelError && (error.code === 'missing' || error.code === 'integrity')) return false
      throw error
    }
  }

  /** Verification never accesses the network and never trusts a saved "installed" flag. */
  async readyPath(model: WhisperModel, signal: AbortSignal): Promise<string> {
    check(model, signal)
    const path = join(this.dir, files[model].name)
    await this.verifyFile(path, model, signal)
    return path
  }

  /** Hash the bytes on disk, including the staged file before atomic publication. */
  private async verifyFile(path: string, model: WhisperModel, signal: AbortSignal) {
    try {
      if (!(await lstat(this.dir)).isDirectory()) throw new VoiceModelError('disk')
      const info = await lstat(path, { bigint: true })
      if (!info.isFile() || info.size !== BigInt(MODEL_BYTES[model])) throw new VoiceModelError('integrity')
      const hash = createHash('sha256')
      const stream = createReadStream(path, { signal, highWaterMark: 1024 * 1024, end: MODEL_BYTES[model] })
      for await (const chunk of stream) hash.update(chunk)
      const after = await lstat(path, { bigint: true })
      check(model, signal)
      if (info.dev !== after.dev || info.ino !== after.ino || info.size !== after.size ||
          info.mtimeNs !== after.mtimeNs || hash.digest('hex') !== files[model].sha256) {
        throw new VoiceModelError('integrity')
      }
    } catch (error) {
      check(model, signal)
      if (error instanceof VoiceModelError) throw error
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new VoiceModelError('missing')
      throw new VoiceModelError('disk')
    }
  }

  async download(model: WhisperModel, signal: AbortSignal, progress: Progress): Promise<void> {
    check(model, signal)
    const target = join(this.dir, files[model].name)
    if (downloading.has(target)) throw new VoiceModelError('busy')
    downloading.add(target)
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 }).catch(diskError)
      if (!(await lstat(this.dir).catch(diskError)).isDirectory()) throw new VoiceModelError('disk')
      // A previous app exit may leave this private staging file. The app holds the profile lock.
      const partial = target + '.part'
      await rm(partial, { force: true }).catch(diskError)
      if (!(await this.installed(model, signal))) {
        const space = await statfs(this.dir).catch(diskError)
        if (space.bavail * space.bsize < MODEL_BYTES[model] + 16 * 1024 * 1024) throw new VoiceModelError('disk')
        check(model, signal)
        try {
          await transfer(model, partial, signal, progress)
          await this.verifyFile(partial, model, signal)
          check(model, signal)
          await rename(partial, target).catch(diskError)
        } finally {
          await rm(partial, { force: true }).catch(diskError)
        }
      }
      progress(MODEL_BYTES[model], MODEL_BYTES[model])
    } finally {
      downloading.delete(target)
    }
  }
}
