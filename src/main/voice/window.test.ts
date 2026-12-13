import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { Services } from '../contracts'
import { installVoice } from './window'
import { VoiceModels } from './models'
import { windowsSpeech } from './windows-speech'

function fixture() {
  const handlers = new Map<string, (event: { senderFrame: object }, ...args: unknown[]) => Promise<unknown>>()
  const mainFrame = {}
  const webContents = Object.assign(new EventEmitter(), {
    mainFrame, send: vi.fn(), ipc: { handle: (name: string, callback: never) => handlers.set(name, callback) }
  })
  const win = Object.assign(new EventEmitter(), {
    webContents, isFocused: vi.fn(() => true), isDestroyed: () => false, isVisible: () => true, isMinimized: () => false
  })
  const secrets = { canStoreSecrets: () => true, getVoiceKey: vi.fn(() => 'private-value'), setVoiceKey: vi.fn() }
  const models = new VoiceModels('unused')
  vi.spyOn(models, 'installed').mockResolvedValue(false)
  installVoice(win as unknown as BrowserWindow, { secrets } as unknown as Services, models)
  const call = (name: string, ...args: unknown[]) => handlers.get('voice:' + name)!({ senderFrame: mainFrame }, ...args)
  return { win, call, handlers, models, secrets }
}

it('limits voice to the active main frame and aborts audio work on blur', async () => {
  const { win, call, handlers } = fixture()
  const speech = vi.spyOn(windowsSpeech, 'microphoneMuted').mockImplementation(signal =>
    new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Private helper problem')))))
  try {
    expect([...handlers.keys()].sort()).toEqual([
      'voice:cancel', 'voice:cancelDownload', 'voice:download', 'voice:microphoneMuted', 'voice:send',
      'voice:setOpenAIKey', 'voice:setup', 'voice:transcribe'
    ])
    for (const handler of handlers.values()) await expect(handler({ senderFrame: {} })).rejects.toThrow('active faibots window')
    win.isFocused.mockReturnValue(false)
    for (const op of ['setup', 'setOpenAIKey', 'download', 'microphoneMuted', 'transcribe', 'send']) {
      await expect(call(op)).rejects.toThrow('active faibots window')
    }
    win.isFocused.mockReturnValue(true)
    expect(speech).not.toHaveBeenCalled()
    const pending = call('microphoneMuted')
    win.emit('blur')
    await expect(pending).rejects.toThrow(/^Voice request failed\.$/)
    expect(speech.mock.calls[0]![0].aborted).toBe(true)
  } finally { speech.mockRestore() }
})

it('never exposes the key, rejects malformed keys and lets local setup survive a broken vault', async () => {
  const { call, secrets } = fixture()
  expect(await call('setup')).toEqual({ models: { fast: false, accurate: false }, openAIKey: true, secureStorage: true })
  await expect(call('setOpenAIKey', 'private-value')).rejects.toThrow(/^Voice request failed\.$/)
  expect(secrets.setVoiceKey).not.toHaveBeenCalled()
  await call('setOpenAIKey', 'sk-test-only-placeholder')
  await call('setOpenAIKey', '')
  expect(secrets.setVoiceKey.mock.calls).toEqual([['sk-test-only-placeholder'], [null]])
  secrets.getVoiceKey.mockImplementationOnce(() => { throw new Error('vault locked') })
  expect(await call('setup')).toMatchObject({ openAIKey: false, secureStorage: false })
})

it.each(['cancelDownload', 'closed', 'did-start-loading', 'render-process-gone'])('stops model transfer on %s', async stop => {
  const { call, models, win } = fixture()
  const request = vi.spyOn(models, 'download').mockImplementation((_name, signal, progress) => {
    progress(10, 100)
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('network details'))))
  })
  await expect(call('download', '../../invalid')).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
  const pending = call('download', 'fast')
  expect(win.webContents.send).toHaveBeenCalledWith('voice:progress', { model: 'fast', downloaded: 10, total: 100 })
  win.emit('blur')
  expect(request.mock.calls[0]![1].aborted).toBe(false)
  if (stop === 'cancelDownload') await call(stop)
  else if (stop === 'closed') win.emit(stop)
  else win.webContents.emit(stop)
  await expect(pending).resolves.toEqual({ error: 'cancelled' })
})

it('queues an immediate retry until the cancelled transfer has released the file', async () => {
  const { call, models } = fixture()
  let finish!: () => void
  const write = vi.spyOn(models, 'download')
    .mockImplementationOnce(() => new Promise<void>(done => { finish = done }))
    .mockResolvedValueOnce(undefined)
  const first = call('download', 'fast')
  await call('cancelDownload')
  const second = call('download', 'fast')
  expect(write).toHaveBeenCalledTimes(1)
  finish()
  await expect(first).resolves.toEqual({ error: 'cancelled' })
  await expect(second).resolves.toEqual({})
  expect(write).toHaveBeenCalledTimes(2)
})
