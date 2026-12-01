import type { ProviderConfig } from '@shared/domain'

/** The selected provider must expose the standard multipart audio transcription endpoint. */
export async function transcribeAudio(input: {
  provider: ProviderConfig; apiKey?: string; model: string; audio: Buffer; mimeType: string; signal: AbortSignal
}, fetchImpl: typeof fetch = fetch): Promise<string> {
  const { provider, apiKey, model, signal } = input
  if (!provider.enabled || !['openai', 'openai-compatible'].includes(provider.kind))
    throw new Error('Choose an enabled OpenAI-compatible transcription provider.')
  if (!model.trim() || model.length > 200) throw new Error('Enter the transcription model name.')
  const base = new URL(provider.baseUrl || (provider.kind === 'openai' ? 'https://api.openai.com/v1' : ''))
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
  if (base.username || base.password || base.search || base.hash || (base.protocol !== 'https:' && !(base.protocol === 'http:' && local)))
    throw new Error('Transcription requires HTTPS, or HTTP on localhost.')
  if (provider.hasApiKey && !apiKey) throw new Error('The selected provider key is unavailable.')
  const data = new FormData()
  const extension = input.mimeType.startsWith('audio/ogg') ? 'ogg' : 'webm'
  data.set('file', new Blob([new Uint8Array(input.audio)], { type: input.mimeType }), `recording.${extension}`)
  data.set('model', model.trim())
  data.set('response_format', 'json')
  const response = await fetchImpl(base.toString().replace(/\/$/, '') + '/audio/transcriptions', {
    method: 'POST', body: data, headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]), redirect: 'error'
  })
  if (!response.ok) throw new Error(`Transcription failed (HTTP ${response.status}). Check the provider and model.`)
  const reader = response.body?.getReader()
  if (!reader) throw new Error('The provider returned no transcript.')
  const chunks: Uint8Array[] = []; let length = 0
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break
      length += part.value.length
      if (length > 1024 * 1024) throw new Error('The transcript response exceeds the limit.')
      chunks.push(part.value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { text?: unknown }
  if (typeof parsed.text !== 'string' || !parsed.text.trim() || parsed.text.length > 200_000)
    throw new Error('The provider did not return a usable transcript.')
  return parsed.text
}
