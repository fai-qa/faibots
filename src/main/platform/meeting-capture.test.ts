import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, Session, WebFrameMain } from 'electron'

const native = vi.hoisted(() => ({ sources: vi.fn(), confirm: vi.fn() }))
vi.mock('electron', () => ({
  desktopCapturer: { getSources: native.sources },
  dialog: { showMessageBox: native.confirm }
}))
import { installMeetingCapture } from './meeting-capture'

type Handler = NonNullable<Parameters<Session['setDisplayMediaRequestHandler']>[0]>
type Request = Parameters<Handler>[0]

const screens = [
  { id: 'screen:synthetic-1', name: 'Fictional screen one' },
  { id: 'screen:synthetic-2', name: 'Fictional screen two' }
]

function fixture() {
  const frame = {} as WebFrameMain
  const install = vi.fn<(handler: Handler | null) => void>()
  const window = {
    isDestroyed: vi.fn(() => false),
    webContents: { mainFrame: frame, session: { setDisplayMediaRequestHandler: install } }
  }
  installMeetingCapture(window as unknown as BrowserWindow)
  const handler = install.mock.calls[0]![0]!
  const request = (patch: Partial<Request> = {}) => ({
    frame, audioRequested: true, videoRequested: true, securityOrigin: 'file://', userGesture: true, ...patch
  }) as Request
  return { window, frame, handler, request }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

describe('meeting computer-audio permission boundary', () => {
  beforeEach(() => {
    native.sources.mockReset().mockResolvedValue(screens)
    native.confirm.mockReset().mockResolvedValue({ response: 1 })
  })

  it.each([
    ['a missing frame', { frame: null }],
    ['a different frame', { frame: {} as WebFrameMain }],
    ['a video-only request', { audioRequested: false }]
  ] as const)('refuses %s without discovery or a prompt', async (_label, patch) => {
    const { handler, request } = fixture()
    const callback = vi.fn()
    await handler(request(patch), callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
    expect(native.sources).not.toHaveBeenCalled()
    expect(native.confirm).not.toHaveBeenCalled()
  })

  it('refuses an already destroyed window before asking for screens', async () => {
    const { window, handler, request } = fixture()
    window.isDestroyed.mockReturnValue(true)
    const callback = vi.fn()
    await handler(request(), callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
    expect(native.sources).not.toHaveBeenCalled()
    expect(native.confirm).not.toHaveBeenCalled()
  })

  it('waits for explicit confirmation, with cancellation as the native default', async () => {
    const { window, handler, request } = fixture()
    const choice = deferred<{ response: number }>()
    native.confirm.mockReturnValue(choice.promise)
    const callback = vi.fn()
    const pending = handler(request(), callback)
    await vi.waitFor(() => expect(native.confirm).toHaveBeenCalledOnce())
    expect(callback).not.toHaveBeenCalled()
    expect(native.sources).toHaveBeenCalledExactlyOnceWith({
      types: ['screen'], thumbnailSize: { width: 0, height: 0 }
    })
    expect(native.confirm).toHaveBeenCalledWith(window, expect.objectContaining({
      buttons: ['Cancel', 'Fictional screen one', 'Fictional screen two'], defaultId: 0, cancelId: 0
    }))
    choice.resolve({ response: 0 })
    await pending
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('grants loopback audio only for the screen the owner confirmed', async () => {
    const { handler, request } = fixture()
    native.confirm.mockResolvedValue({ response: 2 })
    const callback = vi.fn()
    await handler(request(), callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith({ video: screens[1], audio: 'loopback' })
  })

  it.each([-1, 3, Number.NaN])('refuses an invalid screen selection (%s)', async response => {
    const { handler, request } = fixture()
    native.confirm.mockResolvedValue({ response })
    const callback = vi.fn()
    await handler(request(), callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
  })

  it.each(['destroyed window', 'replaced main frame'] as const)('refuses confirmation after a %s', async change => {
    const { window, handler, request } = fixture()
    const choice = deferred<{ response: number }>()
    native.confirm.mockReturnValue(choice.promise)
    const callback = vi.fn()
    const pending = handler(request(), callback)
    await vi.waitFor(() => expect(native.confirm).toHaveBeenCalledOnce())
    if (change === 'destroyed window') window.isDestroyed.mockReturnValue(true)
    else window.webContents.mainFrame = {} as WebFrameMain
    choice.resolve({ response: 1 })
    await pending
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('refuses when no screen is available without displaying a confirmation', async () => {
    const { handler, request } = fixture()
    native.sources.mockResolvedValue([])
    const callback = vi.fn()
    await handler(request(), callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
    expect(native.confirm).not.toHaveBeenCalled()
  })

  it.each(['discovery', 'confirmation'] as const)('refuses when native %s fails', async stage => {
    const { handler, request } = fixture()
    const failing = stage === 'discovery' ? native.sources : native.confirm
    failing.mockRejectedValue(new Error('Synthetic native failure'))
    const callback = vi.fn()
    await handler(request(), callback)
    expect(callback).toHaveBeenCalledExactlyOnceWith(null)
  })
})
