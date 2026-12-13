import { afterEach, expect, it, vi } from 'vitest'
import { openMicrophone, playReply, toPcm } from './audio'

afterEach(() => vi.unstubAllGlobals())

it('immediately releases a microphone granted after key-up', async () => {
  let resolve!: (stream: MediaStream) => void
  const late = new Promise<MediaStream>(finish => { resolve = finish })
  const stop = vi.fn()
  const getUserMedia = vi.fn(() => late)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  const controller = new AbortController()
  const pending = openMicrophone(controller.signal, vi.fn())
  controller.abort()
  resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream)
  await expect(pending).rejects.toThrow()
  expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: true, video: false })
  expect(stop).toHaveBeenCalledOnce()
})

it('stops hardware before awaiting the final webm chunk, then cancels pending decode', async () => {
  const stop = vi.fn()
  const track = { stop, onended: null as (() => void) | null }
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } })
  let complete: () => void
  vi.stubGlobal('MediaRecorder', class {
    state = 'recording'
    onstop = () => {}
    start() { complete = () => this.onstop() }
    stop() { this.state = 'inactive' }
  })
  const controller = new AbortController()
  const capture = await openMicrophone(controller.signal, vi.fn())
  const done = capture.finish()
  expect(stop).toHaveBeenCalledOnce()
  controller.abort()
  complete!()
  await expect(done).rejects.toThrow()
  expect(stop).toHaveBeenCalledOnce()
})

it.each([0, 1])('gives retry instructions for a %i-byte recording', async size => {
  const stop = vi.fn()
  const decodeAudioData = vi.fn(async () => { throw new Error('Unable to decode audio data') })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) } })
  vi.stubGlobal('MediaRecorder', class {
    state = 'recording'
    ondataavailable = (_event: { data: Blob }) => {}
    onstop = () => {}
    start() {}
    stop() {
      this.ondataavailable({ data: new Blob([new ArrayBuffer(size)]) })
      this.onstop()
    }
  })
  vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decodeAudioData })
  const capture = await openMicrophone(new AbortController().signal, vi.fn())
  await expect(capture.finish()).rejects.toThrow(/Hold a little longer/)
  expect(stop).toHaveBeenCalledOnce()
  expect(decodeAudioData).toHaveBeenCalledTimes(size)
})

it('distinguishes short clips and silence without changing the audible threshold', () => {
  expect(() => toPcm(new Float32Array(5000))).toThrow(/Hold a little longer/)
  const samples = new Float32Array(16_000)
  expect(toPcm(samples)).toBeNull()
  samples.fill(-0.02, 0, 159)
  expect(toPcm(samples)).toBeNull()
  samples[159] = 0.02
  expect(toPcm(samples)?.byteLength).toBe(32000)
})

it('clamps signal to signed mono samples', () => {
  const samples = new Float32Array(16_000)
  samples.fill(0.25)
  samples.set([-2, 0, 2])
  expect([...new Int16Array(toPcm(samples)!).slice(0, 3)]).toEqual([-32768, 0, 32767])
})

it('barge-in stops playback immediately and releases the audio context', async () => {
  const stop = vi.fn()
  const close = vi.fn(async () => {})
  const start = vi.fn()
  vi.stubGlobal('AudioContext', class {
    close = close
    createBuffer = () => ({ getChannelData: () => new Float32Array(2) })
    createBufferSource = () => ({ connect: vi.fn(), start, stop })
  })
  const controller = new AbortController()
  const playback = playReply(new Int16Array([40, -60]).buffer, controller.signal)
  expect(start).toHaveBeenCalledOnce()
  controller.abort()
  expect(stop).toHaveBeenCalledOnce()
  await playback
  expect(close).toHaveBeenCalledOnce()
})
