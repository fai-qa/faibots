import type { MeetingInput } from '@shared/meetings'
import { MAX_AUDIO_CHUNK } from '@shared/meetings'

/** Persist sequential chunks while recording; closing a pane awaits the last recorder event. */
export async function captureAudio(input: MeetingInput, append: (bytes: Uint8Array, sequence: number) => Promise<void>,
  onInterrupted: () => void, signal?: AbortSignal) {
  const streams: MediaStream[] = []
  const released = new Set<MediaStreamTrack>()
  let context: AudioContext | undefined
  let output: MediaStreamAudioDestinationNode | undefined
  let closing: Promise<void> | undefined
  let stopRecording: (() => Promise<void>) | undefined
  const abortError = () => new DOMException('Recording was cancelled.', 'AbortError')
  const checkActive = () => { if (signal?.aborted) throw abortError() }
  const releaseTracks = (stream: MediaStream) => {
    for (const track of stream.getTracks()) {
      if (released.has(track)) continue
      released.add(track)
      track.onended = null
      track.stop()
    }
  }
  const release = () => {
    streams.forEach(releaseTracks)
    if (output) releaseTracks(output.stream)
    if (context && !closing) closing = context.close()
    return closing ?? Promise.resolve()
  }
  let rejectAbort: (error: Error) => void = () => {}
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject })
  // A signal may fire after setup has returned, when there is no acquisition race.
  void aborted.catch(() => {})
  const onAbort = () => {
    rejectAbort(abortError())
    if (stopRecording) void stopRecording().catch(() => {})
    else void release().catch(() => {})
  }
  const acquire = (request: Promise<MediaStream>) => Promise.race([
    request.then(stream => {
      // Browser permission prompts cannot be cancelled; dispose their late result.
      if (signal?.aborted) { releaseTracks(stream); throw abortError() }
      streams.push(stream)
      return stream
    }),
    aborted
  ])
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    checkActive()
    if (input !== 'computer') await acquire(navigator.mediaDevices.getUserMedia({ audio: true, video: false }))
    checkActive()
    if (input !== 'microphone') {
      const display = await acquire(navigator.mediaDevices.getDisplayMedia({ audio: true, video: true }))
      if (!display.getAudioTracks().length) throw new Error('Computer audio capture is unavailable on this device.')
    }
    checkActive()
    context = new AudioContext()
    output = context.createMediaStreamDestination()
    for (const stream of streams) context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(output)
    await Promise.race([context.resume(), aborted])
    checkActive()
    const recorder = new MediaRecorder(output.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 64_000 })
    let queue = Promise.resolve(), sequence = 0, failure: unknown, stopping = false, notified = false
    let completion: Promise<void> | undefined
    const stopped = new Promise<void>(resolve => {
      recorder.onstop = () => { resolve(); if (!stopping) interrupt() }
    })
    const stop = () => {
      if (completion) return completion
      stopping = true
      signal?.removeEventListener('abort', onAbort)
      if (recorder.state !== 'inactive') recorder.stop()
      // Release hardware now; the queued final data event is still drained below.
      const cleanup = release()
      void cleanup.catch(() => {})
      completion = (async () => {
        await stopped
        await queue
        await cleanup
        if (failure) throw failure
      })()
      return completion
    }
    const interrupt = () => {
      if (notified || stopping) return
      notified = true
      void stop().catch(() => {})
      onInterrupted()
    }
    stopRecording = stop
    recorder.ondataavailable = event => {
      if (!event.data.size) return
      queue = queue.then(async () => {
        if (failure) return
        const data = new Uint8Array(await event.data.arrayBuffer())
        for (let start = 0; start < data.length; start += MAX_AUDIO_CHUNK)
          await append(data.slice(start, start + MAX_AUDIO_CHUNK), sequence++)
      }).catch(error => { failure = error; interrupt() })
    }
    recorder.onerror = () => { failure = new Error('The audio recorder stopped unexpectedly.'); interrupt() }
    for (const stream of streams) stream.getTracks().forEach(track => { track.onended = interrupt })
    recorder.start(1000)
    return { stop }
  } catch (error) {
    signal?.removeEventListener('abort', onAbort)
    await release()
    throw error
  }
}
