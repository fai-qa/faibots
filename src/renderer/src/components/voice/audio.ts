import { VOICE_RATE, VOICE_SECONDS } from '@shared/voice'

const SHORT_RECORDING = 'Hold a little longer and speak after Listening appears.'

// Null means a valid clip below the audible threshold. Only Windows can confirm mute.
export function toPcm(samples: Float32Array): ArrayBuffer | null {
  if (samples.length < VOICE_RATE / 3) throw new Error(SHORT_RECORDING)
  if (samples.length > VOICE_SECONDS * VOICE_RATE) throw new Error('Try a shorter message.')
  const pcm = new Int16Array(samples.length)
  let audible = 0
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i]!
    if (Math.abs(sample) > 0.01) audible++
    pcm[i] = Math.round(Math.min(32767, Math.max(-32768, sample * 32768)))
  }
  return audible < 160 ? null : pcm.buffer
}

export async function openMicrophone(signal: AbortSignal, interrupted: () => void) {
  signal.throwIfAborted()
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
  const tracks = stream.getTracks()
  let recorder: MediaRecorder | undefined
  let released = false
  const release = () => {
    if (released) return
    released = true
    signal.removeEventListener('abort', release)
    for (const track of tracks) {
      track.onended = null
      track.stop()
    }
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
