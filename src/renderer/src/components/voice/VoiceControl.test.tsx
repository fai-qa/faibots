import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MODEL_BYTES, type DownloadResult, type ModelProgress, type VoiceBridge } from '@shared/voice'
import { installTestDom } from '../chat/test-dom'
import { VoiceControl } from './VoiceControl'
import { getOptions } from './VoiceSettings'
import { openMicrophone, playReply } from './audio'

vi.mock('./audio', () => ({ openMicrophone: vi.fn(), playReply: vi.fn() }))
const api = {
  setup: vi.fn(), download: vi.fn(), onProgress: vi.fn(), cancelDownload: vi.fn(), setOpenAIKey: vi.fn(),
  microphoneMuted: vi.fn(), transcribe: vi.fn(), send: vi.fn(), cancel: vi.fn()
} satisfies VoiceBridge
const installed = { models: { fast: true, accurate: false }, openAIKey: false, secureStorage: true }
const finish = vi.fn()
let host: HTMLElement, root: Root
let focused: boolean
const listeners = new Map<string, (event: object) => void>()

function render(blocked = '') {
  return act(async () => root.render(<VoiceControl api={api} host={host} conversationId="chat" blocked={blocked} />))
}
function press(name: string, extra = {}) {
  return act(async () => listeners.get(name)?.({
    code: 'Space', ctrlKey: true, target: document.body, isTrusted: true, preventDefault() {}, stopPropagation() {}, ...extra
  }))
}
function button(label: string) {
  return [...document.body.querySelectorAll('button')].find(node =>
    node.getAttribute('aria-label') === label || node.textContent === label)!
}
function click(label: string) {
  return act(async () => { button(label).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}
async function enable(autoSend = false) {
  await click('Talk to fai')
  if (autoSend) await click('Send on release')
  await click('Enable voice')
}

beforeEach(async () => {
  vi.resetAllMocks()
  const doc = installTestDom()
  Object.defineProperty(doc, 'oninput', { value: null, configurable: true })
  const create = doc.createElement.bind(doc)
  vi.spyOn(doc, 'createElement').mockImplementation(tag => {
    const node = create(tag)
    if (tag === 'select') Object.defineProperty(node, 'options', { get: () => node.querySelectorAll('option') })
    return node
  })
  focused = true
  Object.assign(document, { hasFocus: () => focused })
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  Object.assign(window, {
    addEventListener: (name: string, callback: (event: object) => void) => listeners.set(name, callback),
    removeEventListener: (name: string) => listeners.delete(name)
  })
  api.setup.mockResolvedValue(installed)
  api.onProgress.mockReturnValue(vi.fn())
  api.setOpenAIKey.mockResolvedValue(undefined)
  api.cancelDownload.mockResolvedValue(undefined)
  api.download.mockResolvedValue({})
  api.send.mockResolvedValue({ kind: 'audio', samples: new ArrayBuffer(8) })
  api.cancel.mockResolvedValue(undefined)
  api.transcribe.mockResolvedValue({ text: 'Good morning', confidence: 0.95 })
  vi.mocked(openMicrophone).mockResolvedValue({ finish })
  finish.mockResolvedValue(new ArrayBuffer(36_000))
  host = document.createElement('div')
  document.body.appendChild(document.createElement('div')).appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
  await render()
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.removeChild(host.parentNode!)
  listeners.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('starts off, ignores repeated presses and waits for review before sending a spoken message', async () => {
  await press('keydown')
  expect(openMicrophone).not.toHaveBeenCalled()
  expect(api.setup).not.toHaveBeenCalled()
  await enable()
  await press('keydown')
  await press('keydown', { repeat: true })
  expect(openMicrophone).toHaveBeenCalledOnce()
  expect(host.textContent).toContain('Release to review')
  await press('keyup', { code: 'ControlLeft', key: 'Control' })
  await press('keyup')
  expect(finish).toHaveBeenCalledOnce()
  expect(api.microphoneMuted).not.toHaveBeenCalled()
  expect(api.send).not.toHaveBeenCalled()
  expect(host.textContent).toContain('Review your message')
  await click('Send to fai')
  expect(api.send).toHaveBeenCalledExactlyOnceWith({
    conversationId: 'chat', text: 'Good morning', locale: 'auto', readAloud: true
  })
  expect(playReply).toHaveBeenCalledOnce()
  await click('Voice settings')
  await click('Turn off voice')
  await press('keydown')
  expect(openMicrophone).toHaveBeenCalledOnce()
})

it('explains a confirmed mute, never auto-sends silence and accepts speech on retry', async () => {
  await enable(true)
  finish.mockResolvedValueOnce(null)
  api.microphoneMuted.mockResolvedValueOnce(true)
  await press('keydown')
  expect(api.microphoneMuted).not.toHaveBeenCalled()
  await press('keyup')
  expect(api.microphoneMuted).toHaveBeenCalledExactlyOnceWith()
  expect(host.textContent).toContain('default microphone is muted')
  expect(host.textContent).toContain('Settings → System → Sound → Input')
  expect(api.transcribe).not.toHaveBeenCalled()
  expect(api.send).not.toHaveBeenCalled()
  await press('keydown')
  await press('keyup')
  expect(api.microphoneMuted).toHaveBeenCalledOnce()
  expect(api.send).toHaveBeenCalledOnce()
})

it.each(['quiet', 'unavailable', 'timeout'])('keeps general guidance for %s input checks', async reason => {
  await enable(true)
  vi.useFakeTimers()
  finish.mockResolvedValueOnce(null)
  if (reason === 'quiet') api.microphoneMuted.mockResolvedValueOnce(false)
  else if (reason === 'timeout') api.microphoneMuted.mockReturnValueOnce(new Promise(() => {}))
  else api.microphoneMuted.mockRejectedValueOnce(new Error('Helper unavailable'))
  await press('keydown')
  await press('keyup')
  await act(async () => { vi.advanceTimersByTime(4_000) })
  expect(host.textContent).toContain('I couldn’t hear you')
  expect(host.textContent).not.toContain('is muted')
  expect(api.transcribe).not.toHaveBeenCalled()
  expect(api.send).not.toHaveBeenCalled()
})

it.each(['retry', 'Escape', 'blur'])('ignores a late mute result after %s', async action => {
  await enable()
  finish.mockResolvedValueOnce(null)
  let complete!: (muted: boolean) => void
  api.microphoneMuted.mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
  await press('keydown')
  await press('keyup')
  expect(host.textContent).toContain('Checking microphone')
  if (action === 'retry') await press('keydown')
  else if (action === 'Escape') await press('keydown', { key: 'Escape', code: 'Escape' })
  else await press('blur')
  await act(async () => { complete(true) })
  expect(host.textContent).not.toContain('muted')
  if (action === 'retry') {
    expect(host.textContent).toContain('Listening')
    await press('keyup')
    expect(host.textContent).toContain('Review your message')
  }
  expect(api.send).not.toHaveBeenCalled()
})

it('skips mute checks on short clips and late silence from an abandoned hold', async () => {
  await enable()
  finish.mockRejectedValueOnce(new Error('Hold a little longer'))
  await press('keydown')
  await press('keyup')
  expect(host.textContent).toContain('Hold a little longer')
  let complete!: (value: null) => void
  finish.mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
  await press('keydown')
  await press('keyup')
  await press('keydown')
  await act(async () => { complete(null) })
  expect(api.microphoneMuted).not.toHaveBeenCalled()
  expect(host.textContent).toContain('Listening')
})

it('keeps an erased review open on Enter without sending blank text', async () => {
  await enable()
  await press('keydown')
  await press('keyup')
  const input = host.querySelector('textarea')!
  await act(async () => {
    input.value = '  '
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(button('Send to fai').hasAttribute('disabled')).toBe(true)
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  expect(host.textContent).toContain('Review your message')
  expect(api.send).not.toHaveBeenCalled()
})

it('only auto-sends confident speech with explicit opt-in, and can interrupt the answer', async () => {
  await enable(true)
  vi.mocked(playReply).mockImplementationOnce((_samples, signal) =>
    new Promise<void>(resolve => signal.addEventListener('abort', () => resolve())))
  await press('keydown')
  expect(host.textContent).toContain('Release to send')
  await press('keyup')
  expect(api.send).toHaveBeenCalledOnce()
  expect(host.textContent).toContain('speaking')
  await press('keydown')
  expect(vi.mocked(playReply).mock.calls[0]![1].aborted).toBe(true)
  api.transcribe.mockResolvedValueOnce({ text: 'Maybe', confidence: 0.3 })
  await press('keyup')
  expect(host.textContent).toContain('Check the message')
  expect(api.send).toHaveBeenCalledOnce()
})

it('does not capture in a hidden window, from synthetic input, or over a typed draft', async () => {
  await enable(true)
  focused = false
  await press('keydown')
  await press('keyup')
  focused = true
  await press('keydown', { isTrusted: false })
  await render('Clear your draft')
  await press('keydown')
  await press('keyup')
  expect(openMicrophone).not.toHaveBeenCalled()
  expect(host.textContent).toContain('Clear your draft')
})

it.each([8_000, 31_998])('always reviews a short word (%i PCM bytes), even with high confidence', async size => {
  await enable(true)
  finish.mockResolvedValueOnce(new ArrayBuffer(size))
  api.transcribe.mockResolvedValueOnce({ text: 'نعم', confidence: 1 })
  await press('keydown')
  await press('keyup')
  expect(api.send).not.toHaveBeenCalled()
  expect(host.querySelector('textarea')?.getAttribute('dir')).toBe('auto')
  expect(button('Send to fai')).toBeDefined()
})

it('keeps a sent reply readable when a local playback voice is unavailable', async () => {
  await enable()
  api.send.mockResolvedValueOnce({ kind: 'unavailable' })
  await press('keydown')
  await press('keyup')
  await click('Send to fai')
  expect(host.textContent).toContain('Read the reply in chat or add a Windows voice for the reply’s language.')
  expect(host.textContent).not.toContain('Voice settings')
  expect(playReply).not.toHaveBeenCalled()
})

it('cancels the microphone on blur, Escape and timeout without sending', async () => {
  await enable(true)
  vi.useFakeTimers()
  await press('keydown')
  await press('blur')
  expect(vi.mocked(openMicrophone).mock.calls[0]![0].aborted).toBe(true)
  await press('keydown')
  await press('keydown', { key: 'Escape', code: 'Escape' })
  expect(vi.mocked(openMicrophone).mock.calls[1]![0].aborted).toBe(true)
  await press('keyup')
  await press('keydown')
  await act(async () => { vi.advanceTimersByTime(30_000) })
  expect(host.textContent).toContain('cancelled')
  expect(vi.mocked(openMicrophone).mock.calls[2]![0].aborted).toBe(true)
  await press('keyup')
  expect(api.transcribe).not.toHaveBeenCalled()
  expect(api.send).not.toHaveBeenCalled()
})

it.each(['Ctrl+Space', 'F8'])('leaves %s to other editors and cancels capture when focus leaves the composer', async shortcut => {
  await click('Talk to fai')
  await click(shortcut)
  await click('Enable voice')
  const keys = shortcut === 'F8' ? { code: 'F8', ctrlKey: false } : {}
  const other = document.body.appendChild(document.createElement('aside'))
  try {
    for (const label of ['Find in chat', 'Search bots', 'Details']) {
      const target = other.appendChild(document.createElement(label === 'Details' ? 'textarea' : 'input'))
      target.setAttribute('aria-label', label)
      const preventDefault = vi.fn()
      await press('keydown', { ...keys, target, preventDefault })
      await press('keyup', { ...keys, target })
      expect(preventDefault).not.toHaveBeenCalled()
    }
    expect(openMicrophone).not.toHaveBeenCalled()
    const target = host.parentNode!.appendChild(document.createElement('textarea'))
    await press('keydown', { ...keys, target })
    expect(openMicrophone).toHaveBeenCalledOnce()
    await act(async () => { other.firstChild!.dispatchEvent(new Event('focusin', { bubbles: true })) })
    expect(vi.mocked(openMicrophone).mock.calls[0]![0].aborted).toBe(true)
    await press('keyup', keys)
    expect(api.transcribe).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
  } finally { document.body.removeChild(other) }
})

it('drops a late transcript after navigation and a denied microphone offers help', async () => {
  await enable(true)
  vi.mocked(openMicrophone).mockRejectedValueOnce(new DOMException('', 'NotAllowedError'))
  await press('keydown')
  await press('keyup')
  expect(host.textContent).toContain('Windows Settings')
  let complete!: (reply: object) => void
  api.transcribe.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  await press('keydown')
  await press('keyup')
  await act(async () => root.render(null))
  await act(async () => { complete({ text: 'Delayed transcript', confidence: 1 }) })
  expect(api.send).not.toHaveBeenCalled()
})

async function select(label: string, value: string) {
  const field = document.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!
  await act(async () => {
    field.value = value
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

it('uses an installed local model without network setup and sends only the selected transcription options', async () => {
  api.setup.mockResolvedValue({ ...installed, models: { fast: true, accurate: true } })
  await click('Talk to fai')
  expect(button('Local Whisper').getAttribute('aria-checked')).toBe('true')
  await select('Whisper model', 'accurate')
  await select('Speech language', 'ar')
  await click('Enable voice')
  await press('keydown')
  const level = vi.mocked(openMicrophone).mock.calls[0]![2]!
  await act(async () => level(67))
  expect(host.querySelector('[aria-label="Microphone level"]')?.getAttribute('aria-valuenow')).toBe('67')
  await press('keyup')
  await act(async () => level(42))
  expect(host.querySelector('[aria-label="Microphone level"]')).toBeNull()
  expect(api.download).not.toHaveBeenCalled()
  expect(api.transcribe).toHaveBeenCalledExactlyOnceWith(expect.any(ArrayBuffer), {
    engine: 'local', model: 'accurate', language: 'ar'
  })
  await click('Send to fai')
  expect(api.send).toHaveBeenCalledWith(expect.objectContaining({ locale: 'ar' }))
})

it('does not start a model download before consent, shows progress and can retry a cancelled attempt', async () => {
  api.setup.mockResolvedValue({ ...installed, models: { fast: false, accurate: false } })
  let progress!: (event: ModelProgress) => void
  const unsubscribe = vi.fn()
  api.onProgress.mockImplementation(listener => { progress = listener; return unsubscribe })
  let done!: (result: DownloadResult) => void
  api.download.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
  await click('Talk to fai')
  expect(document.body.textContent).toContain('148 MB')
  expect(api.download).not.toHaveBeenCalled()
  await click('Enable voice')
  expect(api.download).toHaveBeenCalledExactlyOnceWith('fast')
  await act(async () => progress({ model: 'fast', downloaded: Math.floor(MODEL_BYTES.fast / 2), total: MODEL_BYTES.fast }))
  expect(document.body.textContent).toContain('50%')
  await click('Cancel download')
  await act(async () => done({}))
  expect(api.cancelDownload).toHaveBeenCalledOnce()
  expect(localStorage.setItem).not.toHaveBeenCalled()
  api.download.mockResolvedValueOnce({ error: 'integrity' })
  await click('Retry download')
  expect(document.body.textContent).toContain('verification')
  await click('Retry download')
  expect(unsubscribe).toHaveBeenCalled()
  expect(button('Hold to talk')).toBeDefined()
  expect(localStorage.setItem).toHaveBeenCalledOnce()
  expect(openMicrophone).not.toHaveBeenCalled()
})

it('aborts model setup on close and ignores a late success', async () => {
  let done!: (result: DownloadResult) => void
  api.download.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
  await click('Talk to fai')
  await select('Whisper model', 'accurate')
  await click('Enable voice')
  await click('Close')
  expect(api.cancelDownload).toHaveBeenCalledOnce()
  await act(async () => done({}))
  expect(localStorage.setItem).not.toHaveBeenCalled()
  expect(button('Talk to fai')).toBeDefined()
})

it('cancels an unfinished check for installed model files when settings close', async () => {
  api.setup.mockReturnValueOnce(new Promise(() => {}))
  await click('Talk to fai')
  expect(button('Enable voice').hasAttribute('disabled')).toBe(true)
  await click('Close')
  expect(api.cancelDownload).toHaveBeenCalledOnce()
  expect(api.download).not.toHaveBeenCalled()
  expect(api.setOpenAIKey).not.toHaveBeenCalled()
})

it('ignores old or malformed voice preferences and never defaults to cloud', () => {
  for (const value of [
    { locale: 'en-US', shortcut: 'F8', autoSend: true, readAloud: true },
    { engine: 'openai', language: 'en', shortcut: 'F8', autoSend: true, readAloud: true },
    { engine: 'other', language: 'en', model: 'fast', shortcut: 'F8', autoSend: true, readAloud: true }
  ]) {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(value) })
    expect(getOptions()).toBeNull()
  }
})

it('requires a separate key, discloses cloud processing, forces review and forgets the key', async () => {
  await click('Talk to fai')
  await click('Send on release')
  await click('OpenAI')
  expect(button('Enable voice').hasAttribute('disabled')).toBe(true)
  expect(document.body.textContent).toContain('OpenAI receives')
  expect(document.body.textContent).toContain('API charges')
  const input = document.querySelector<HTMLInputElement>('[aria-label="OpenAI API key"]')!
  expect(input.type).toBe('password')
  expect(input.getAttribute('autoComplete')).toBe('off')
  expect(input.getAttribute('spellCheck')).toBe('false')
  await act(async () => {
    input.value = 'fictional-test-key'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('Enable voice')
  expect(input.value).toBe('')
  expect(api.setOpenAIKey).toHaveBeenCalledExactlyOnceWith('fictional-test-key')
  expect(JSON.stringify(vi.mocked(localStorage.setItem).mock.calls)).not.toContain('fictional-test-key')
  expect(button('Hold to talk').textContent).toContain('OpenAI')
  await press('keydown')
  expect(host.textContent).toContain('Release to review')
  await press('keyup')
  expect(api.transcribe).toHaveBeenCalledWith(expect.any(ArrayBuffer), expect.objectContaining({ engine: 'openai' }))
  expect(button('Send to fai')).toBeDefined()
  expect(api.send).not.toHaveBeenCalled()
  await click('Cancel')
  api.setup.mockResolvedValue({ ...installed, openAIKey: true })
  await click('Voice settings')
  await click('Forget key')
  expect(api.setOpenAIKey).toHaveBeenLastCalledWith('')
  expect(localStorage.removeItem).toHaveBeenCalled()
  expect(button('Enable voice').hasAttribute('disabled')).toBe(true)
})

it('can still enable local transcription if protected key storage is unavailable', async () => {
  api.setup.mockResolvedValue({ ...installed, secureStorage: false })
  await click('Talk to fai')
  await click('OpenAI')
  expect(button('Enable voice').hasAttribute('disabled')).toBe(true)
  await click('Local Whisper')
  await click('Enable voice')
  expect(button('Hold to talk')).toBeDefined()
  expect(api.setOpenAIKey).not.toHaveBeenCalled()
})

it('clears a rejected key without reflecting the value or saving cloud preferences', async () => {
  api.setOpenAIKey.mockRejectedValueOnce(new Error('rejected fictional-test-key'))
  await click('Talk to fai')
  await click('OpenAI')
  const input = document.querySelector<HTMLInputElement>('[aria-label="OpenAI API key"]')!
  await act(async () => {
    input.value = 'fictional-test-key'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('Enable voice')
  expect(input.value).toBe('')
  expect(document.body.textContent).not.toContain('fictional-test-key')
  expect(document.body.textContent).toContain('Couldn’t save the key')
  expect(button('Enable voice').hasAttribute('disabled')).toBe(true)
  expect(localStorage.setItem).not.toHaveBeenCalled()
  expect(api.transcribe).not.toHaveBeenCalled()
})

it('offers an installed model offline after a network error fetching another one', async () => {
  api.setup.mockResolvedValue({ ...installed, models: { fast: false, accurate: true } })
  api.download.mockResolvedValueOnce({ error: 'network' })
  await click('Talk to fai')
  expect(document.body.textContent).toContain('Ready offline')
  await select('Whisper model', 'fast')
  await click('Enable voice')
  expect(document.body.textContent).toContain('Check your connection')
  await select('Whisper model', 'accurate')
  expect(document.body.textContent).not.toContain('Check your connection')
  await click('Enable voice')
  expect(api.download).toHaveBeenCalledExactlyOnceWith('fast')
  expect(button('Hold to talk')).toBeDefined()
})

it('allows a slow transcription to finish and ignores a late result after the local deadline', async () => {
  await enable(true)
  vi.useFakeTimers()
  let done!: (result: object) => void
  api.transcribe.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
  await press('keydown')
  await press('keyup')
  await act(async () => { vi.advanceTimersByTime(120_000) })
  expect(host.textContent).toContain('Turning speech into text')
  await act(async () => { vi.advanceTimersByTime(5_000) })
  expect(host.textContent).toContain('too long')
  await act(async () => done({ text: 'Old result', confidence: 1 }))
  expect(api.send).not.toHaveBeenCalled()
})

it.each(['model', 'key', 'quota', 'network', 'service', 'runtime', 'timeout'])('never auto-sends after a %s error', async error => {
  await enable(true)
  api.transcribe.mockResolvedValueOnce({ error, text: 'Discard', confidence: 1 })
  await press('keydown')
  await press('keyup')
  expect(api.send).not.toHaveBeenCalled()
  expect(button('Dismiss voice message')).toBeDefined()
})
