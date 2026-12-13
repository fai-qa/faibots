import { VOICE_RATE, VOICE_SECONDS } from '@shared/voice'

const SHORT_RECORDING = 'Hold a little longer and speak after Listening appears.'

// Null means a valid clip below the audible threshold. Only Windows can confirm mute.
export function toPcm(samples: Float32Array): ArrayBuffer | null {
  if (samples.length < VOICE_RATE / 4) throw new Error(SHORT_RECORDING)
  if (samples.length > VOICE_SECONDS * VOICE_RATE) throw new Error('Try a shorter message.')
  const frameSize = VOICE_RATE / 50
  const frames: number[] = []
  let audible = 0
  let peak = 0
  let power = 0
  let count = 0
  for (const sample of samples) {
    const amplitude = Math.abs(sample)
    if (amplitude > 0.01) audible++
    if (amplitude > peak) peak = amplitude
    power += sample * sample
    if (++count === frameSize) {
      frames.push(power / frameSize)
      power = count = 0
    }
  }
  if (audible < 160) {
    // Soft speech can peak at just -50 dBFS. Require two 20 ms frames at least
    // 6 dB above the estimated background before boosting a very quiet recording.
    frames.sort((a, b) => a - b)
    const background = frames[Math.floor(frames.length / 5)]!
    if (frames[frames.length - 2]! <= Math.max(0.0004 ** 2, 4 * background)) return null
  }
  // Keep quiet words and pauses intact. Use one bounded gain across the entire clip.
  const gain = peak > 1 ? 1 / peak : Math.min(20, Math.max(1, 0.2 / peak))
  const pcm = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]! * gain
    pcm[i] = Math.round(Math.min(32767, Math.max(-32768, sample * 32768)))
  }
  return pcm.buffer
}

// The analyser taps the existing stream. Never connect the user's mic to the speakers.
function startMeter(stream: MediaStream, report: (level: number) => void) {
  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const stop = () => {
    clearInterval(timer)
    source?.disconnect()
    if (context) void context.close().catch(() => {})
    context = undefined
    source = undefined
  }
  try {
    context = new AudioContext()
    source = context.createMediaStreamSource(stream)
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    source.connect(analyser)
    const samples = new Float32Array(analyser.fftSize)
    timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      let power = 0
      for (const sample of samples) power += sample * sample
      const decibels = 10 * Math.log10(power / samples.length)
      report(Math.max(0, Math.min(100, Math.round((decibels + 70) * 100 / 70))))
    }, 80)
    if (context.state === 'suspended') void context.resume().catch(stop)
  } catch { stop() } // Capture can continue even if a level meter is unavailable.
  return stop
}

export async function openMicrophone(signal: AbortSignal, interrupted: () => void, onLevel?: (level: number) => void) {
  signal.throwIfAborted()
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
  const tracks = stream.getTracks()
  let recorder: MediaRecorder | undefined
  let stopMeter: (() => void) | undefined
  let released = false
  const release = () => {
    if (released) return
    released = true
    signal.removeEventListener('abort', release)
    for (const track of tracks) {
      track.onended = null
      track.stop()
    }
    stopMeter?.()
    if (recorder?.state === 'recording') recorder.stop()
  }
  try {
    // A permission request can resolve after key-up, blur, navigation or timeout.
    signal.throwIfAborted()
    signal.addEventListener('abort', release, { once: true })
    const chunks: Blob[] = []
    const recording = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 64_000 })
    recorder = recording
    recording.ondataavailable = event => { if (!signal.aborted && event.data.size) chunks.push(event.data) }
    const stopped = new Promise<void>(resolve => {
      recording.onstop = () => {
        resolve()
        if (!released) interrupted()
      }
    })
    recording.onerror = interrupted
    for (const track of tracks) track.onended = interrupted
    recording.start()
    if (onLevel) stopMeter = startMeter(stream, onLevel)
    return {
      async finish() {
        // Release hardware synchronously, before conversion or IPC.
        release()
        await stopped
        signal.throwIfAborted()
        if (!chunks.length) throw new Error(SHORT_RECORDING)
        const bytes = await new Blob(chunks).arrayBuffer()
        // A quick tap can yield only a WebM header and no decodable audio frames.
        const context = new OfflineAudioContext(1, 1, VOICE_RATE)
        const audio = await context.decodeAudioData(bytes).catch(() => { throw new Error(SHORT_RECORDING) })
        signal.throwIfAborted()
        return toPcm(audio.getChannelData(0))
      }
    }
  } catch (error) {
    release()
    throw error
  }
}

export async function playReply(samples: ArrayBuffer, signal: AbortSignal) {
  signal.throwIfAborted()
  const context = new AudioContext()
  try {
    const pcm = new Int16Array(samples)
    const audio = context.createBuffer(1, pcm.length, VOICE_RATE)
    const channel = audio.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i]! / 32768
    const source = context.createBufferSource()
    source.buffer = audio
    source.connect(context.destination)
    await new Promise<void>((resolve, reject) => {
      const stop = () => { source.stop(); resolve() }
      signal.addEventListener('abort', stop, { once: true })
      source.onended = () => { signal.removeEventListener('abort', stop); resolve() }
      source.start()
      if (context.state === 'suspended') void context.resume().catch(reject)
    })
  } finally {
    await context.close()
  }
}
