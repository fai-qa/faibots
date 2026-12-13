import { expect, it } from 'vitest'
import { replyLanguage, windowsSpeech } from './windows-speech'

it('reads the reply in its dominant language, even if the question used the other language', () => {
  expect(replyLanguage('غداً الساعة العاشرة', 'en')).toBe('ar')
  expect(replyLanguage('See you tomorrow', 'ar')).toBe('en')
  expect(replyLanguage('12', 'ar')).toBe('ar')
})

it('rejects long replies and pre-cancelled requests without starting a helper', async () => {
  await expect(windowsSpeech.synthesize('x'.repeat(1000), 'auto', new AbortController().signal)).rejects.toThrow()
  await expect(windowsSpeech.microphoneMuted(AbortSignal.abort())).rejects.toThrow()
  await expect(windowsSpeech.synthesize('Test', 'en', AbortSignal.abort())).rejects.toThrow()
})

it.runIf(process.env.FAIBOTS_TEST_MIC_STATE === '1')('reads the Windows mute flag without opening an audio stream', async () => {
  expect(typeof await windowsSpeech.microphoneMuted(new AbortController().signal)).toBe('boolean')
})

it.runIf(process.env.FAIBOTS_TEST_READOUT === '1')('generates reply audio in memory without using a speaker', async () => {
  const pcm = await windowsSpeech.synthesize('This is a short reply.', 'auto', new AbortController().signal)
  expect(pcm.byteLength).toBeGreaterThan(16000)
  expect(new Int16Array(pcm).some(value => value > 300)).toBe(true)
}, 20_000)
