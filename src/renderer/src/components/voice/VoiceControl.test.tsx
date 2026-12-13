import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VoiceBridge } from '@shared/voice'
import { installTestDom } from '../chat/test-dom'
import { VoiceControl } from './VoiceControl'
import { openMicrophone, playReply } from './audio'

vi.mock('./audio', () => ({ openMicrophone: vi.fn(), playReply: vi.fn() }))
const api = {
  languages: vi.fn(), microphoneMuted: vi.fn(), transcribe: vi.fn(), send: vi.fn(), cancel: vi.fn()
} satisfies VoiceBridge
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
  api.languages.mockResolvedValue([{ locale: 'en-US', label: 'English', canSpeak: true }])
  api.send.mockResolvedValue({ kind: 'audio', samples: new ArrayBuffer(8) })
  api.cancel.mockResolvedValue(undefined)
  api.transcribe.mockResolvedValue({ text: 'Good morning', confidence: 0.95 })
  vi.mocked(openMicrophone).mockResolvedValue({ finish })
  finish.mockResolvedValue(new ArrayBuffer(20000))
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
  expect(api.languages).not.toHaveBeenCalled()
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
    conversationId: 'chat', text: 'Good morning', locale: 'en-US', readAloud: true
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

it('never starts capture or enables the shortcut without a desktop recognizer', async () => {
  api.languages.mockResolvedValueOnce([])
  await click('Talk to fai')
  expect(button('Enable voice').hasAttribute('disabled')).toBe(true)
  expect(document.body.textContent).toContain('No desktop speech')
  expect(openMicrophone).not.toHaveBeenCalled()
})

it('requires an explicit replacement when Windows no longer has the saved speech language', async () => {
  await enable()
  api.languages.mockResolvedValueOnce([{ locale: 'fr-FR', label: 'French', canSpeak: false }])
  await click('Voice settings')
  expect(button('Save').hasAttribute('disabled')).toBe(true)
  expect(document.body.textContent).toContain('no longer available')
  const select = document.body.querySelector('select')!
  await act(async () => {
    select.value = 'fr-FR'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(button('Save').hasAttribute('disabled')).toBe(false)
  await click('Save')
  await press('keydown')
  await press('keyup')
  expect(api.transcribe).toHaveBeenCalledExactlyOnceWith(expect.any(ArrayBuffer), 'fr-FR')
})
