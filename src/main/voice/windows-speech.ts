import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { z } from 'zod'
import { VOICE_RATE, VOICE_SECONDS, VOICE_TEXT_LIMIT } from '@shared/voice'
import { MICROPHONE_MUTE_QUERY } from './windows-mute'

const localeName = z.string().regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8}){1,2}$/)
const languages = z.array(z.object({ locale: localeName, label: z.string().max(150), canSpeak: z.boolean() }))
const transcript = z.object({ text: z.string().max(VOICE_TEXT_LIMIT), confidence: z.number().min(0).max(1) })

// This fixed program ships inside the integrity-checked main bundle. Only data goes to stdin.
// Both paths explicitly bind to streams, never the default microphone or speakers.
const PROGRAM = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$recognizers = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000, 16, 1)
if ($request.action -eq 'transcribe') {
  $info = $recognizers | Where-Object { $_.Culture.Name -eq $request.locale } | Select-Object -First 1
  if (!$info) { throw 'No recognizer' }
  $engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($info)
  $stream = [IO.MemoryStream]::new()
  try {
    $pcm = [Convert]::FromBase64String($request.audio)
    $stream.Write($pcm, 0, $pcm.Length)
    # Pad the last syllable with silence so releasing the button does not trim it.
    $stream.SetLength($stream.Length + 38400)
    $stream.Position = 0
    $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $engine.SetInputToAudioStream($stream, $format)
    $words = @()
    $score = 1.0
    while ($result = $engine.Recognize()) {
      $words += $result.Text
      $score = [Math]::Min($score, [double]$result.Confidence)
      if ($words.Count -ge 60) { throw 'Too many phrases' }
    }
    if (!$words.Count) { $score = 0 }
    $response = @{ text=($words -join ' '); confidence=$score }
  } finally {
    $engine.Dispose()
    $stream.Dispose()
  }
} else {
  $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
  $stream = [IO.MemoryStream]::new()
  try {
    $voices = @($synth.GetInstalledVoices() | Where-Object Enabled | ForEach-Object { $_.VoiceInfo })
    if ($request.action -eq 'languages') {
      $response = @($recognizers | ForEach-Object {
        $culture = $_.Culture
        @{ locale=$culture.Name; label=$culture.DisplayName; canSpeak=($voices.Culture.Name -contains $culture.Name) }
      })
    } elseif ($request.action -eq 'synthesize') {
      $voice = $voices | Where-Object { $_.Culture.Name -eq $request.locale } | Select-Object -First 1
      if (!$voice) { throw 'No voice' }
      $synth.SelectVoice($voice.Name)
      $synth.SetOutputToAudioStream($stream, $format)
      $synth.Speak([string]$request.text)
      $synth.SetOutputToNull()
      $response = [Convert]::ToBase64String($stream.ToArray())
    } else { throw 'Unsupported request' }
  } finally {
    $synth.Dispose()
    $stream.Dispose()
  }
}
[Console]::Out.Write((ConvertTo-Json -InputObject $response -Compress))
`

function run(request: object | 'microphoneMuted', signal: AbortSignal): Promise<unknown> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    if (process.platform !== 'win32' || !process.env.SystemRoot) throw new Error('Windows speech is unavailable.')
    const executable = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const fail = () => reject(new Error('Windows speech is unavailable.'))
    const muteCheck = request === 'microphoneMuted'
    const program = muteCheck ? MICROPHONE_MUTE_QUERY : PROGRAM
    const child = execFile(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', program], {
      windowsHide: true, signal, timeout: muteCheck ? 3_000 : 15_000,
      maxBuffer: muteCheck ? 4096 : 4 * 1024 * 1024, encoding: 'utf8'
    }, (error, output) => {
      if (error || signal.aborted) return fail()
      try { resolve(JSON.parse(output)) } catch { fail() }
    })
    child.stdin?.on('error', fail)
    child.stdin?.end(muteCheck ? '' : JSON.stringify(request), 'utf8')
  })
}

export const windowsSpeech = {
  async microphoneMuted(signal: AbortSignal) {
    return z.boolean().parse(await run('microphoneMuted', signal))
  },

  async languages(signal: AbortSignal) {
    return languages.parse(await run({ action: 'languages' }, signal))
  },

  async transcribe(samples: ArrayBuffer, locale: string, signal: AbortSignal) {
    if (!(samples instanceof ArrayBuffer) || samples.byteLength % 2 || samples.byteLength < VOICE_RATE / 2 ||
        samples.byteLength > VOICE_RATE * VOICE_SECONDS * 2) throw new Error('Invalid recording.')
    return transcript.parse(await run({
      action: 'transcribe', locale: localeName.parse(locale), audio: Buffer.from(samples).toString('base64')
    }, signal))
  },

  async synthesize(text: string, locale: string, signal: AbortSignal): Promise<ArrayBuffer> {
    if (!text || text.length > 650) throw new Error('Invalid reply.')
    const output = await run({ action: 'synthesize', locale: localeName.parse(locale), text }, signal)
    if (typeof output !== 'string') throw new Error('Missing audio.')
    const pcm = Buffer.from(output, 'base64')
    if (!pcm.length || pcm.length % 2) throw new Error('Invalid audio.')
    return Uint8Array.from(pcm).buffer
  }
}
