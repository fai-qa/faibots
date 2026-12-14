import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { MATCH_REPLY_VOICE, replyLanguage, windowsSpeech } from './windows-speech'

it.runIf(process.platform === 'win32')('skips broken desktop voices and checks all language codes', async () => {
  const shell = join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const script = String.raw`
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $ErrorActionPreference = 'Stop'
    $request = @{ language = 'ar' }
    $tokens = foreach ($code in @('missing', 'not-hex', 'ffffffff', '409', 'bad-id;409;401', '401')) {
      $item = [pscustomobject]@{ code = $code }
      Add-Member -InputObject $item -MemberType ScriptMethod -Name GetAttribute -Value {
        if ($this.code -eq 'missing') { throw 'No language' }
        return $this.code
      }
      $item
    }
    $setupMs = $clock.ElapsedMilliseconds
    foreach ($language in @('ar', 'en', 'fr')) {
      $request.language = $language
      $match = $tokens | ${MATCH_REPLY_VOICE}
      if ($null -eq $match) { [Console]::WriteLine('none') }
      else { [Console]::WriteLine($match.code) }
    }
    [Console]::WriteLine($setupMs)
    [Console]::WriteLine($clock.ElapsedMilliseconds)
  `
  // A cold Windows runner can spend the entire test budget starting PowerShell.
  // Bound the child separately and keep the original limit on the fixture and all three lookups.
  const start = performance.now()
  const { stdout } = await promisify(execFile)(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  const [arabic, english, unavailable, setup, elapsed] = stdout.trim().split(/\r?\n/)
  console.info('Windows voice selection (ms)', {
    total: Math.round(performance.now() - start), setup: Number(setup), matching: Number(elapsed) - Number(setup)
  })
  expect([arabic, english, unavailable]).toEqual(['bad-id;409;401', '409', 'none'])
  expect(Number(elapsed)).toBeLessThan(15_000)
}, 65_000)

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
