import { writeFileSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, readdir, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VoiceModels } from './models'

// Tiny fixtures exercise real hashing, streaming, staging and publication without
// network access or injecting a model name, URL or checksum through the product API.
vi.mock('@shared/voice', () => ({ MODEL_BYTES: { fast: 5, accurate: 8 } }))
const hashed = vi.hoisted(() => vi.fn())
vi.mock('node:crypto', async original => {
  const { createHash } = await original<typeof import('node:crypto')>()
  const fixture = createHash('sha256').update('model').digest('hex')
  return { createHash(algorithm: string) {
    const hash = createHash(algorithm)
    return {
      update: (chunk: Buffer) => { hashed(chunk.length); return hash.update(chunk) },
      digest: () => {
        const hex = hash.digest('hex')
        return hex === fixture ? '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe' : hex
      }
    }
  } }
})
const free = vi.hoisted(() => ({ bytes: 0 }))
vi.mock('node:fs/promises', async original => ({
  ...await original<typeof import('node:fs/promises')>(),
  statfs: async () => ({ bsize: 1, bavail: free.bytes })
}))

describe('local speech model storage', () => {
  let root: string, dir: string, path: string, models: VoiceModels
  const fetchModel = vi.fn<typeof fetch>()
  const signal = new AbortController().signal
  const progress = vi.fn()

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'faibots-test-models-'))
    dir = join(root, 'voice-models')
    path = join(dir, 'ggml-base.bin')
    models = new VoiceModels(root)
    hashed.mockReset()
    free.bytes = 1024 * 1024 * 1024
    vi.stubGlobal('fetch', fetchModel.mockReset())
    progress.mockReset()
  })
  afterEach(async () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await rm(root, { recursive: true, force: true })
  })

  it('hashes the download once, reuses it for setup and speech, then checks again in a fresh session', async () => {
    fetchModel.mockResolvedValueOnce(new Response('model'))
    await models.download('fast', signal, progress)
    expect(await models.installed('fast', signal)).toBe(true)
    expect(await models.readyPath('fast', signal)).toBe(path)
    await models.download('fast', signal, progress)
    expect(hashed.mock.calls).toEqual([[5]])
    const next = new VoiceModels(root)
    await Promise.all([next.installed('fast', signal), next.readyPath('fast', signal)])
    expect(hashed.mock.calls).toEqual([[5], [5]])
    expect(fetchModel).toHaveBeenCalledTimes(1)
  })

  it.each(['in place', 'replacement'])('detects a same-size edit %s even with a restored modification time', async edit => {
    await mkdir(dir)
    const fixed = new Date('2021-01-01T00:00:00Z')
    await writeFile(path, 'model')
    await utimes(path, fixed, fixed)
    await models.readyPath('fast', signal)
    expect(await models.installed('fast', signal)).toBe(true)
    expect(hashed).toHaveBeenCalledOnce()
    if (edit === 'replacement') await rename(path, path + '.old')
    await writeFile(path, 'alter')
    await utimes(path, fixed, fixed)
    await expect(models.readyPath('fast', signal)).rejects.toMatchObject({ code: 'integrity' })
    expect(hashed).toHaveBeenCalledTimes(2)
    await writeFile(path, 'model')
    expect(await models.installed('fast', signal)).toBe(true)
    expect(await models.readyPath('fast', signal)).toBe(path)
    expect(hashed).toHaveBeenCalledTimes(3)
    expect(fetchModel).not.toHaveBeenCalled()
  })

  it('does not cache a file changed during hashing, an interrupted check or an invalid size', async () => {
    await mkdir(dir)
    await writeFile(path, 'model')
    hashed.mockImplementationOnce(() => writeFileSync(path, 'other'))
    await expect(models.readyPath('fast', signal)).rejects.toMatchObject({ code: 'integrity' })
    const controller = new AbortController()
    await writeFile(path, 'model')
    hashed.mockImplementationOnce(() => controller.abort())
    await expect(models.readyPath('fast', controller.signal)).rejects.toMatchObject({ code: 'cancelled' })
    expect(await models.readyPath('fast', signal)).toBe(path)
    expect(hashed).toHaveBeenCalledTimes(3)
    await writeFile(path, 'bad')
    expect(await models.installed('fast', signal)).toBe(false)
    await rm(path)
    await expect(models.readyPath('fast', signal)).rejects.toMatchObject({ code: 'missing' })
  })

  it('keeps concurrent checks independent when the first reader is cancelled', async () => {
    await mkdir(dir)
    await writeFile(path, 'model')
    const first = new AbortController()
    hashed.mockImplementationOnce(() => first.abort())
    await Promise.all([
      expect(models.readyPath('fast', first.signal)).rejects.toMatchObject({ code: 'cancelled' }),
      expect(models.readyPath('fast', signal)).resolves.toBe(path),
      expect(models.readyPath('fast', signal)).resolves.toBe(path)
    ])
    expect(hashed).toHaveBeenCalledTimes(2)
  })

  it('rejects a directory replaced by a junction even if it points to the verified file', async () => {
    await mkdir(dir)
    await writeFile(path, 'model')
    expect(await models.readyPath('fast', signal)).toBe(path)
    const other = join(root, 'renamed')
    await rename(dir, other)
    await symlink(other, dir, 'junction')
    await expect(models.readyPath('fast', signal)).rejects.toMatchObject({ code: 'disk' })
    expect(hashed).toHaveBeenCalledOnce()
  })

  it('fetches a fixed revision anonymously, replaces a stale partial, then works offline across restarts', async () => {
    await mkdir(dir)
    await writeFile(path + '.part', 'old')
    expect(await models.installed('fast', signal)).toBe(false)
    await expect(models.readyPath('fast', signal)).rejects.toMatchObject({ code: 'missing' })
    expect(fetchModel).not.toHaveBeenCalled()
    fetchModel.mockResolvedValueOnce(Response.redirect('https://us.aws.cdn.hf.co/fixture'))
      .mockResolvedValueOnce(new Response('model', { headers: { 'Content-Length': '5' } }))
    await models.download('fast', signal, progress)
    expect(String(fetchModel.mock.calls[0]?.[0])).toBe('https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin')
    for (const [, options] of fetchModel.mock.calls) {
      expect(options).toMatchObject({ redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer' })
    }
    expect(progress).toHaveBeenLastCalledWith(5, 5)
    expect(await readFile(path, 'utf8')).toBe('model')
    expect(await readdir(dir)).toEqual(['ggml-base.bin'])
    const restarted = new VoiceModels(root)
    expect(await restarted.readyPath('fast', signal)).toBe(path)
    expect(await restarted.installed('fast', signal)).toBe(true)
    await restarted.download('fast', signal, progress)
    expect(fetchModel).toHaveBeenCalledTimes(2)
    await writeFile(path, 'alter')
    expect(await restarted.installed('fast', signal)).toBe(false)
    await expect(restarted.readyPath('fast', signal)).rejects.toMatchObject({ code: 'integrity' })
    expect(fetchModel).toHaveBeenCalledTimes(2)
  })

  it.each(['http://huggingface.co/', 'https://attacker.invalid/', 'https://us.aws.cdn.hf.co.invalid/',
    'https://name@huggingface.co/', 'https://huggingface.co:8443/'])('rejects an untrusted redirect to %s', async url => {
    fetchModel.mockResolvedValueOnce(Response.redirect(url))
    await expect(models.download('accurate', signal, progress)).rejects.toMatchObject({ code: 'network' })
    expect(String(fetchModel.mock.calls[0]?.[0])).toContain('/ggml-small.bin')
    expect(fetchModel).toHaveBeenCalledTimes(1)
    expect(await readdir(dir)).toEqual([])
  })

  it('stops a redirect loop', async () => {
    fetchModel.mockImplementation(async () => Response.redirect('https://huggingface.co/loop'))
    await expect(models.download('fast', signal, progress)).rejects.toMatchObject({ code: 'network' })
    expect(fetchModel).toHaveBeenCalledTimes(6)
    expect(await readdir(dir)).toEqual([])
  })

  it.each([['bad!!', null], ['tiny', null], ['oversized', null], ['model', '6']] as const)(
    'discards a corrupt response with body %s and length header %s', async (body, length) => {
      fetchModel.mockResolvedValueOnce(new Response(body, { headers: length ? { 'Content-Length': length } : {} }))
      await expect(models.download('fast', signal, progress)).rejects.toMatchObject({ code: 'integrity' })
      expect(await readdir(dir)).toEqual([])
      expect(progress).not.toHaveBeenCalledWith(5, 5)
    })

  it('verifies the staged file if disk contents change while receiving valid bytes', async () => {
    let finish!: () => void
    fetchModel.mockResolvedValueOnce(new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(Buffer.from('m'))
        finish = () => { stream.enqueue(Buffer.from('odel')); stream.close() }
      }
    })))
    await expect(models.download('fast', signal, bytes => {
      if (bytes !== 1) return
      writeFileSync(path + '.part', 'x', { flag: 'r+' })
      finish()
    })).rejects.toMatchObject({ code: 'integrity' })
    expect(await readdir(dir)).toEqual([])
  })

  it('keeps a previous file untouched on failure, hides network details and permits an explicit retry', async () => {
    await mkdir(dir)
    await writeFile(path, 'old')
    fetchModel.mockRejectedValueOnce(new Error('sensitive network details')).mockResolvedValueOnce(new Response('model'))
    await expect(models.download('fast', signal, progress)).rejects.toMatchObject({
      code: 'network', message: expect.not.stringContaining('sensitive')
    })
    expect(await readFile(path, 'utf8')).toBe('old')
    await models.download('fast', signal, progress)
    expect(await models.readyPath('fast', signal)).toBe(path)
    expect(fetchModel).toHaveBeenCalledTimes(2)
  })

  it.each(['cancelled', 'timeout'])('releases a stalled response when %s and removes its partial file', async code => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const controller = new AbortController()
    const cancel = vi.fn()
    fetchModel.mockResolvedValueOnce(new Response(new ReadableStream({
      start(stream) { stream.enqueue(Buffer.from('m')) }, cancel
    })))
    let started!: () => void
    const writing = new Promise<void>(resolve => { started = resolve })
    const download = models.download('fast', controller.signal, bytes => { if (bytes) started() })
    const result = expect(download).rejects.toMatchObject({ code })
    await writing
    expect(await readFile(path + '.part', 'utf8')).toBe('m')
    expect(await models.installed('fast', signal)).toBe(false)
    await expect(new VoiceModels(root).download('fast', signal, progress)).rejects.toMatchObject({ code: 'busy' })
    if (code === 'cancelled') controller.abort()
    else await vi.advanceTimersByTimeAsync(30_001)
    await result
    expect(cancel).toHaveBeenCalledOnce()
    expect(await readdir(dir)).toEqual([])
  })

  it('refuses unknown inputs, cancellation and low disk space before any network access', async () => {
    await expect(models.download('../other' as 'fast', signal, progress)).rejects.toMatchObject({ code: 'invalid' })
    await expect(models.download('fast', AbortSignal.abort(), progress)).rejects.toMatchObject({ code: 'cancelled' })
    free.bytes = 0
    await expect(models.download('fast', signal, progress)).rejects.toMatchObject({ code: 'disk' })
    expect(fetchModel).not.toHaveBeenCalled()
  })

  it('does not write through a directory junction', async () => {
    const other = join(root, 'elsewhere')
    await mkdir(other)
    await symlink(other, dir, 'junction')
    await expect(models.download('fast', signal, progress)).rejects.toMatchObject({ code: 'disk' })
    expect(await readdir(other)).toEqual([])
    expect(fetchModel).not.toHaveBeenCalled()
  })
})
