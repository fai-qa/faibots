import { createHash } from 'node:crypto'
import type { BigIntStats } from 'node:fs'
import { lstat, mkdir, open, rename, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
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

// Keep the file ID and nanosecond timestamps as bigints. Modification time can
// be restored after an edit, and a new file can have the same length and name.
function sameFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.birthtimeNs === b.birthtimeNs && a.mtimeNs === b.mtimeNs
}
function unchanged(a: BigIntStats, b: BigIntStats) {
  return sameFile(a, b) && a.ctimeNs === b.ctimeNs
}

// Windows can give consecutive writes the very same 100 ns timestamp within a
// system clock tick. For a just-written file, let two 16 ms ticks pass before
// reading the bytes. A later write can then invalidate this digest even when
// the writer restores mtime. This is never on the unchanged-model path.
async function settleChangeTime(info: BigIntStats, signal: AbortSignal) {
  if (process.platform === 'win32' && Date.now() - Number(info.ctimeNs / 1_000_000n) < 32) {
    await delay(32, undefined, { signal })
  }
}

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
  private readonly verified = new Map<WhisperModel, BigIntStats>()
  private readonly pending = new Map<WhisperModel, Promise<void>>()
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

  /** A cold session checks the pinned digest. Each use rechecks the path and file identity. */
  async readyPath(model: WhisperModel, signal: AbortSignal): Promise<string> {
    check(model, signal)
    const path = join(this.dir, files[model].name)
    // Let simultaneous setup and push-to-talk share the first hash. Each caller
    // still checks its own cancellation and stats the path again after waiting.
    const request = this.verifyInstalled(path, model, signal, this.pending.get(model))
    this.pending.set(model, request)
    try {
      await request
      check(model, signal)
      return path
    } finally {
      if (this.pending.get(model) === request) this.pending.delete(model)
    }
  }

  private remember(model: WhisperModel, info: BigIntStats) {
    // Some filesystems expose no usable file identity or change time. Fail
    // closed there by hashing on every use. No trust record is written to disk.
    if (info.dev && info.ino && info.mtimeNs && info.ctimeNs % 1_000_000_000n !== 0n) this.verified.set(model, info)
    else this.verified.delete(model)
  }

  private async inspect(path: string, model: WhisperModel) {
    if (!(await lstat(this.dir)).isDirectory()) throw new VoiceModelError('disk')
    const info = await lstat(path, { bigint: true })
    if (!info.isFile() || info.size !== BigInt(MODEL_BYTES[model])) throw new VoiceModelError('integrity')
    return info
  }

  private async verifyInstalled(path: string, model: WhisperModel, signal: AbortSignal, previous?: Promise<void>) {
    if (previous) await previous.catch(() => {})
    check(model, signal)
    try {
      const info = await this.inspect(path, model)
      check(model, signal)
      const known = this.verified.get(model)
      if (known && unchanged(known, info)) return
      this.verified.delete(model)
      await this.verifyFile(path, model, info, signal)
      this.remember(model, info)
    } catch (error) {
      check(model, signal)
      this.verified.delete(model)
      if (error instanceof VoiceModelError) throw error
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new VoiceModelError('missing')
      throw new VoiceModelError('disk')
    }
  }

  /** Bind the hash to the open file and reject a replacement during the read. */
  private async verifyFile(path: string, model: WhisperModel, info: BigIntStats, signal: AbortSignal) {
    await settleChangeTime(info, signal)
    const file = await open(path, 'r')
    try {
      if (!unchanged(info, await file.stat({ bigint: true }))) throw new VoiceModelError('integrity')
      const hash = createHash('sha256')
      const stream = file.createReadStream({ signal, highWaterMark: 1024 * 1024, end: MODEL_BYTES[model] })
      for await (const chunk of stream) hash.update(chunk)
      if (!unchanged(info, await this.inspect(path, model)) || hash.digest('hex') !== files[model].sha256) {
        throw new VoiceModelError('integrity')
      }
    } finally { await file.close() }
    check(model, signal)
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
          const staged = await this.inspect(partial, model)
          await this.verifyFile(partial, model, staged, signal)
          check(model, signal)
          await rename(partial, target).catch(diskError)
          // Rename can change ctime. Carry trust across only this publication
          // and only for the very same verified file, then pin its new ctime.
          const published = await this.inspect(target, model)
          if (sameFile(staged, published)) {
            if (published.ctimeNs !== staged.ctimeNs) {
              await settleChangeTime(published, signal)
              if (!unchanged(published, await this.inspect(target, model))) throw new VoiceModelError('integrity')
            }
            this.remember(model, published)
          } else await this.readyPath(model, signal)
        } catch (error) {
          check(model, signal)
          if (error instanceof VoiceModelError) throw error
          throw new VoiceModelError('disk')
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
