import { afterEach, expect, it, vi } from 'vitest'
import { openMicrophone, playReply, toPcm } from './audio'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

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

it.each(['release', 'abort'])('meters a single microphone stream and closes all level monitoring on %s', async action => {
  vi.useFakeTimers()
  const stop = vi.fn()
  const stream = { getTracks: () => [{ stop }] }
  const getUserMedia = vi.fn(async () => stream)
  const close = vi.fn(async () => {})
  const disconnect = vi.fn()
  const connect = vi.fn()
  const createMediaStreamSource = vi.fn(() => ({ connect, disconnect }))
  let amplitude = 0
  const analyser = { getFloatTimeDomainData: (samples: Float32Array) => samples.fill(amplitude) }
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('MediaRecorder', class {
    state = 'recording'
    onstop = () => {}
    start() {}
    stop() { this.onstop() }
  })
  vi.stubGlobal('AudioContext', class {
    close = close
    createMediaStreamSource = createMediaStreamSource
    createAnalyser = () => analyser
  })
  const report = vi.fn()
  const controller = new AbortController()
  const capture = await openMicrophone(controller.signal, vi.fn(), report)
  expect(getUserMedia).toHaveBeenCalledOnce()
  expect(createMediaStreamSource).toHaveBeenCalledExactlyOnceWith(stream)
  expect(connect).toHaveBeenCalledExactlyOnceWith(analyser)
  vi.advanceTimersByTime(80)
  expect(report).toHaveBeenLastCalledWith(0)
  amplitude = 0.003
  vi.advanceTimersByTime(80)
  expect(report.mock.lastCall![0]).toBeGreaterThan(0)
  amplitude = 1
  vi.advanceTimersByTime(80)
  expect(report).toHaveBeenLastCalledWith(100)
  if (action === 'release') await expect(capture.finish()).rejects.toThrow(/Hold a little longer/)
  controller.abort()
  expect(stop).toHaveBeenCalledOnce()
  expect(disconnect).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(1_000)
  expect(report).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)
})

it('distinguishes short clips, silence and very brief spikes from speech', () => {
  expect(() => toPcm(new Float32Array(3999).fill(0.5))).toThrow(/Hold a little longer/)
  expect(toPcm(new Float32Array(4000).fill(0.5))?.byteLength).toBe(8000)
  const samples = new Float32Array(16_000)
  expect(toPcm(samples)).toBeNull()
  samples.fill(-0.02, 0, 159)
  expect(toPcm(samples)).toBeNull()
  samples[159] = 0.02
  expect(toPcm(samples)?.byteLength).toBe(32000)
})

it('preserves quiet words, pauses and relative volume without trimming either end', () => {
  const samples = new Float32Array(16_000)
  samples.fill(-0.003, 0, 2_000)
  samples.fill(0.006, 14_000)
  const pcm = new Int16Array(toPcm(samples)!)
  expect(pcm).toHaveLength(samples.length)
  expect(pcm[0]).toBeLessThan(-1000)
  expect(pcm[8_000]).toBe(0)
  expect(pcm[15_999]! / pcm[0]!).toBeCloseTo(-2)
})

it('distinguishes quiet speech dynamics from low steady hiss and an isolated click', () => {
  const samples = new Float32Array(16_000)
  let seed = 1
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    samples[i] = (seed / 2 ** 32 - 0.5) * 0.002
  }
  expect(toPcm(samples)).toBeNull()
  samples[0] = 0.05
  expect(toPcm(samples)).toBeNull()
  samples[0] = 0
  for (let i = 0; i < 5_000; i++) samples[i] = Math.sin(i / 9) * 113 / 32768
  expect(toPcm(samples)?.byteLength).toBe(32_000)
})

it('scales an overloaded signal to signed mono samples without flattening its peaks', () => {
  const samples = new Float32Array(16_000)
  samples.fill(0.25)
  samples.set([-2, 0, 1, 2])
  expect([...new Int16Array(toPcm(samples)!).slice(0, 4)]).toEqual([-32768, 0, 16384, 32767])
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
