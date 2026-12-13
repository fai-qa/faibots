import { describe, expect, it } from 'vitest'
import { windowsSpeech } from './windows-speech'
import { VOICE_RATE, VOICE_SECONDS } from '@shared/voice'

describe('local Windows speech transport', () => {
  const { signal } = new AbortController()
  it('rejects unsafe requests before launching Windows speech', async () => {
    await expect(windowsSpeech.transcribe(new ArrayBuffer(3), 'en-US', signal)).rejects.toThrow()
    await expect(windowsSpeech.transcribe(new ArrayBuffer(VOICE_RATE * 2 * VOICE_SECONDS + 2), 'en-US', signal)).rejects.toThrow()
    await expect(windowsSpeech.transcribe(new ArrayBuffer(32000), 'en-US; exit', signal)).rejects.toThrow()
    await expect(windowsSpeech.synthesize('x'.repeat(1000), 'en-US', signal)).rejects.toThrow()
    await expect(windowsSpeech.languages(AbortSignal.abort())).rejects.toThrow()
    await expect(windowsSpeech.microphoneMuted(AbortSignal.abort())).rejects.toThrow()
  })

  // Optional device check. Read the default input's mute flag without opening an audio stream.
  it.runIf(process.env.FAIBOTS_TEST_MIC_STATE === '1')('reads the Windows input mute flag', async () => {
    expect(typeof await windowsSpeech.microphoneMuted(signal)).toBe('boolean')
  })

  // Opt in on a Windows machine with desktop English dictation and a matching local voice.
  // No microphone, speakers, model, device changes or disk-based recordings.
  it.runIf(process.env.FAIBOTS_VOICE_LOOPBACK === '1')('recognizes a synthesized in-memory English request', async () => {
    const languages = await windowsSpeech.languages(signal)
    const language = languages.find(item => item.locale.startsWith('en-') && item.canSpeak)
    expect(language).toBeDefined()
    const samples = await windowsSpeech.synthesize('What is the weather like today?', language!.locale, signal)
    expect(samples.byteLength).toBeGreaterThan(VOICE_RATE)
    const result = await windowsSpeech.transcribe(samples, language!.locale, signal)
    expect(result.text.toLowerCase()).toMatch(/weather.*today/)
    expect(result.confidence).toBeGreaterThan(0)
    expect(result.confidence).toBeLessThanOrEqual(1)
  }, 45_000)
})
