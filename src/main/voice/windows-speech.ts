import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { MICROPHONE_MUTE_QUERY } from './windows-mute'

// Third-party SAPI tokens can have missing or malformed language metadata.
// Ignore only the bad entry and continue looking for a usable desktop voice.
export const MATCH_REPLY_VOICE = String.raw`Where-Object {
  try { $codes = $_.GetAttribute('Language') -split ';' } catch { return $false }
  foreach ($code in $codes) {
    try {
      $lcid = [Convert]::ToInt32($code.Trim(), 16)
      if ([Globalization.CultureInfo]::GetCultureInfo($lcid).TwoLetterISOLanguageName -eq $request.language) {
        return $true
      }
    } catch { continue }
  }
  return $false
} | Select-Object -First 1`

// SAPI is used only to read replies with an installed local voice. Route to memory
// before speaking and force plain text so a reply cannot execute speech markup.
const READ_REPLY = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$voice = New-Object -ComObject SAPI.SpVoice
$stream = New-Object -ComObject SAPI.SpMemoryStream
$format = New-Object -ComObject SAPI.SpAudioFormat
$format.Type = 18
$stream.Format = $format
$voice.AllowAudioOutputFormatChangesOnNextSet = $false
$voice.AudioOutputStream = $stream
$match = $voice.GetVoices() | ${MATCH_REPLY_VOICE}
if (!$match) { throw 'Missing voice' }
$voice.Voice = $match
$null = $voice.Speak($request.text, 16)
if ($stream.Format.Type -ne 18) { throw 'Unsupported audio format' }
[Console]::Out.Write([Convert]::ToBase64String($stream.GetData()))
`

function run(program: string, signal: AbortSignal, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    if (process.platform !== 'win32' || !process.env.SystemRoot) throw new Error('Windows audio unavailable.')
    const executable = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const fail = () => reject(new Error('Windows audio unavailable.'))
    const child = execFile(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', program], {
      windowsHide: true, signal, timeout: input ? 15_000 : 3_000, maxBuffer: input ? 4 * 1024 * 1024 : 4096, encoding: 'utf8'
    }, (error, output) => error || signal.aborted ? fail() : resolve(output))
    child.stdin?.on('error', fail)
    child.stdin?.end(input ?? '', 'utf8')
  })
}

export function replyLanguage(text: string, locale: string) {
  const arabic = text.match(/\p{Script=Arabic}/gu)?.length ?? 0
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0
  if (arabic === latin) return locale.startsWith('ar') ? 'ar' : 'en'
  return arabic > latin ? 'ar' : 'en'
}

export const windowsSpeech = {
  async microphoneMuted(signal: AbortSignal) {
    return (await run(MICROPHONE_MUTE_QUERY, signal)).trim() === 'true'
  },

  async synthesize(text: string, locale: string, signal: AbortSignal): Promise<ArrayBuffer> {
    if (!text || text.length > 650) throw new Error('Invalid reply.')
    const output = await run(READ_REPLY, signal, JSON.stringify({ text, language: replyLanguage(text, locale) }))
    const pcm = Buffer.from(output, 'base64')
    if (!pcm.length || pcm.length % 2) throw new Error('Invalid audio.')
    return Uint8Array.from(pcm).buffer
  }
}
