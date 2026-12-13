import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { Services } from '../contracts'
import { installVoice } from './window'
import { windowsSpeech } from './windows-speech'

function fixture() {
  const handlers = new Map<string, (event: { senderFrame: object }) => Promise<unknown>>()
  const mainFrame = {}
  const webContents = Object.assign(new EventEmitter(), {
    mainFrame, ipc: { handle: (name: string, callback: never) => handlers.set(name, callback) }
  })
  const win = Object.assign(new EventEmitter(), {
    webContents, isFocused: vi.fn(() => true), isDestroyed: () => false, isVisible: () => true, isMinimized: () => false
  })
  installVoice(win as unknown as BrowserWindow, {} as Services)
  const check = (senderFrame: object = mainFrame) => handlers.get('voice:languages')!({ senderFrame })
  return { win, check, handlers }
}

it('limits speech to explicit channels on the active main frame and aborts child work on blur', async () => {
  const { win, check, handlers } = fixture()
  const speech = vi.spyOn(windowsSpeech, 'languages').mockImplementation(signal =>
    new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Private helper problem')))))
  try {
    expect([...handlers.keys()].sort()).toEqual(['voice:cancel', 'voice:languages', 'voice:send', 'voice:transcribe'])
    await expect(check({})).rejects.toThrow('active faibots window')
    win.isFocused.mockReturnValueOnce(false)
    await expect(check()).rejects.toThrow('active faibots window')
    expect(speech).not.toHaveBeenCalled()
    const pending = check()
    expect(speech).toHaveBeenCalledOnce()
    win.emit('blur')
    await expect(pending).rejects.toThrow(/^Voice request failed\.$/)
    expect(speech.mock.calls[0]![0].aborted).toBe(true)
  } finally {
    speech.mockRestore()
  }
})
