import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_AUDIO_CHUNK } from '@shared/meetings'
import { captureAudio } from './capture'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

class Track {
  onended: (() => void) | null = null
  stop = vi.fn()
  constructor(readonly kind = 'audio') {}
}
class Stream {
  constructor(readonly tracks: Track[] = [new Track()]) {}
  getTracks() { return this.tracks }
  getAudioTracks() { return this.tracks.filter(track => track.kind === 'audio') }
}
const media = (stream: Stream) => stream as unknown as MediaStream
const getUserMedia = vi.fn<() => Promise<MediaStream>>()
const getDisplayMedia = vi.fn<() => Promise<MediaStream>>()
const resume = vi.fn<() => Promise<void>>()
let contexts: Context[]
let recorders: Recorder[]
class Context {
  output = new Stream()
  close = vi.fn(async () => {})
  constructor() { contexts.push(this) }
  createMediaStreamDestination() { return { stream: this.output } }
  createMediaStreamSource() { return { connect: vi.fn() } }
  resume = resume
}
class Recorder {
  state = 'inactive'
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null
  finalData = new Blob([])
  constructor() { recorders.push(this) }
  start = vi.fn(() => { this.state = 'recording' })
  stop = vi.fn(() => {
    this.state = 'inactive'
    queueMicrotask(() => { this.emit(this.finalData); this.onstop?.() })
  })
  emit(data: Blob) { this.ondataavailable?.({ data }) }
}
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }

beforeEach(() => {
  contexts = []; recorders = []
  getUserMedia.mockReset(); getDisplayMedia.mockReset(); resume.mockReset()
  resume.mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, getDisplayMedia } })
  vi.stubGlobal('MediaStream', Stream)
  vi.stubGlobal('AudioContext', Context)
  vi.stubGlobal('MediaRecorder', Recorder)
})
afterEach(() => vi.unstubAllGlobals())

describe('meeting audio capture lifecycle', () => {
  it('does not request hardware when already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(captureAudio('both', vi.fn(), vi.fn(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(getDisplayMedia).not.toHaveBeenCalled()
  })

  it('cancels a pending microphone request and closes its late stream', async () => {
    const pending = deferred<MediaStream>(), microphone = new Stream(), controller = new AbortController()
    getUserMedia.mockReturnValue(pending.promise)
    const result = captureAudio('both', vi.fn(), vi.fn(), controller.signal)
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    await rejected
    pending.resolve(media(microphone))
    await settle()
    expect(microphone.tracks[0]!.stop).toHaveBeenCalledOnce()
    expect(getDisplayMedia).not.toHaveBeenCalled()
    expect(recorders).toHaveLength(0)
  })

  it('immediately releases microphone while display permission is pending and disposes the late display stream', async () => {
    const pending = deferred<MediaStream>(), microphone = new Stream()
    const display = new Stream([new Track(), new Track('video')]), controller = new AbortController()
    getUserMedia.mockResolvedValue(media(microphone))
    getDisplayMedia.mockReturnValue(pending.promise)
    const result = captureAudio('both', vi.fn(), vi.fn(), controller.signal)
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    await settle()
    expect(getDisplayMedia).toHaveBeenCalledOnce()
    controller.abort()
    expect(microphone.tracks[0]!.stop).toHaveBeenCalledOnce()
    await rejected
    pending.resolve(media(display))
    await settle()
    for (const track of display.tracks) expect(track.stop).toHaveBeenCalledOnce()
    expect(microphone.tracks[0]!.stop).toHaveBeenCalledOnce()
    expect(contexts).toHaveLength(0)
  })

  it('releases input, mixed output and context when cancelled during audio context startup', async () => {
    const pending = deferred<void>(), microphone = new Stream(), controller = new AbortController()
    getUserMedia.mockResolvedValue(media(microphone)); resume.mockReturnValue(pending.promise)
    const result = captureAudio('microphone', vi.fn(), vi.fn(), controller.signal)
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    await settle()
    controller.abort()
    expect(microphone.tracks[0]!.stop).toHaveBeenCalledOnce()
    expect(contexts[0]!.output.tracks[0]!.stop).toHaveBeenCalledOnce()
    await rejected
    pending.resolve()
    await settle()
    expect(contexts[0]!.close).toHaveBeenCalledOnce()
    expect(recorders).toHaveLength(0)
  })

  it('shares one stop, immediately releases hardware and waits for final ordered chunk writes', async () => {
    const microphone = new Stream(), writing = deferred<void>()
    getUserMedia.mockResolvedValue(media(microphone))
    const append = vi.fn(async (_bytes: Uint8Array, sequence: number) => { if (sequence === 0) await writing.promise })
    const interrupted = vi.fn()
    const device = await captureAudio('microphone', append, interrupted)
    recorders[0]!.emit(new Blob([new Uint8Array(MAX_AUDIO_CHUNK + 2)]))
    recorders[0]!.finalData = new Blob([new Uint8Array([7])])
    const first = device.stop(), second = device.stop()
    expect(first).toBe(second)
    expect(microphone.tracks[0]!.stop).toHaveBeenCalledOnce()
    let finished = false
    void first.then(() => { finished = true })
    await vi.waitFor(() => expect(append).toHaveBeenCalledOnce())
    expect(finished).toBe(false)
    writing.resolve()
    await first
    expect(append.mock.calls.map(([bytes, sequence]) => [bytes.length, sequence])).toEqual([[MAX_AUDIO_CHUNK, 0], [2, 1], [1, 2]])
    expect(recorders[0]!.stop).toHaveBeenCalledOnce()
    expect(contexts[0]!.close).toHaveBeenCalledOnce()
    expect(contexts[0]!.output.tracks[0]!.stop).toHaveBeenCalledOnce()
    expect(interrupted).not.toHaveBeenCalled()
  })

  it('stops a running recorder on abort and lets its owner await the same final write', async () => {
    const microphone = new Stream(), controller = new AbortController(), append = vi.fn(async () => {})
    getUserMedia.mockResolvedValue(media(microphone))
    const device = await captureAudio('microphone', append, vi.fn(), controller.signal)
    recorders[0]!.finalData = new Blob(['last audio'])
    controller.abort()
    expect(microphone.tracks[0]!.stop).toHaveBeenCalledOnce()
    await device.stop()
    expect(recorders[0]!.stop).toHaveBeenCalledOnce()
    expect(append).toHaveBeenCalledOnce()
    expect(contexts[0]!.close).toHaveBeenCalledOnce()
  })

  it('releases hardware and reports one interruption when display sharing ends', async () => {
    const display = new Stream([new Track(), new Track('video')]), interrupted = vi.fn()
    getDisplayMedia.mockResolvedValue(media(display))
    const device = await captureAudio('computer', vi.fn(), interrupted)
    display.tracks[1]!.onended?.()
    await device.stop()
    expect(interrupted).toHaveBeenCalledOnce()
    for (const track of display.tracks) expect(track.stop).toHaveBeenCalledOnce()
    expect(recorders[0]!.stop).toHaveBeenCalledOnce()
  })

  it('cleans up a display selection with no audio tracks', async () => {
    const display = new Stream([new Track('video')])
    getDisplayMedia.mockResolvedValue(media(display))
    await expect(captureAudio('computer', vi.fn(), vi.fn())).rejects.toThrow('Computer audio capture is unavailable')
    expect(display.tracks[0]!.stop).toHaveBeenCalledOnce()
    expect(contexts).toHaveLength(0)
  })

  it('stops hardware after a failed write and reports the failure to the stop owner', async () => {
    const microphone = new Stream(), failure = new Error('Disk full'), interrupted = vi.fn()
    getUserMedia.mockResolvedValue(media(microphone))
    const device = await captureAudio('microphone', vi.fn().mockRejectedValue(failure), interrupted)
    recorders[0]!.emit(new Blob(['audio']))
    await vi.waitFor(() => expect(interrupted).toHaveBeenCalledOnce())
    expect(microphone.tracks[0]!.stop).toHaveBeenCalledOnce()
    await expect(device.stop()).rejects.toBe(failure)
    expect(recorders[0]!.stop).toHaveBeenCalledOnce()
  })
})
