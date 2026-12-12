import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'

const { runInstalledCommand } = createRequire(import.meta.url)('./fixtures/installed-renderer.cjs')

function probe(filename = 'index.html') {
  const url = 'file:///app/renderer/' + filename
  const location = { href: url }
  const document = { readyState: 'complete' }
  const window: Record<string, unknown> = {}
  const write = vi.fn(() => 'saved')
  const ws = {
    readyState: WebSocket.OPEN,
    onopen: () => {},
    onclose: () => {},
    onmessage: (_event: { data: string }) => {},
    close: vi.fn(),
    send(request: string) {
      const { id, params } = JSON.parse(request)
      let result
      try {
        const value = runInNewContext(params.expression, { location, document, window, write })
        result = { result: { value } }
      } catch (error) {
        result = { exceptionDetails: { exception: { description: String(error) } } }
      }
      ws.onmessage({ data: JSON.stringify({ id, result }) })
    }
  }
  const run = () => {
    const pending = runInstalledCommand(ws, url, filename, 'seed', () => write(), [])
    ws.onopen()
    return pending
  }
  return { url, location, document, window, write, ws, run }
}

afterEach(() => vi.useRealTimers())

it('waits through a complete blank page, navigation and a delayed main preload before writing once', async () => {
  vi.useFakeTimers()
  const p = probe()
  p.location.href = 'about:blank'
  const pending = p.run()
  await vi.advanceTimersByTimeAsync(100)
  p.location.href = p.url
  p.document.readyState = 'loading'
  await vi.advanceTimersByTimeAsync(100)
  p.document.readyState = 'interactive'
  await vi.advanceTimersByTimeAsync(100)
  expect(p.write).not.toHaveBeenCalled()
  p.window.faibots = { invoke() {} }
  await vi.advanceTimersByTimeAsync(100)
  await expect(pending).resolves.toBe('saved')
  expect(p.write).toHaveBeenCalledTimes(1)
  expect(p.ws.close).toHaveBeenCalledOnce()
})

it('times out without dispatching if the main bridge never appears', async () => {
  vi.useFakeTimers()
  const p = probe()
  const assertion = expect(p.run()).rejects.toThrow(/seed index.html.*missing main preload/)
  await vi.advanceTimersByTimeAsync(20_100)
  await assertion
  expect(p.write).not.toHaveBeenCalled()
  expect(p.ws.close).toHaveBeenCalledOnce()
})

it('accepts only the dedicated companion preload', async () => {
  const p = probe('companion.html')
  p.window.faiCompanion = { state() {} }
  await expect(p.run()).resolves.toBe('saved')
  p.window.faibots = { invoke() {} }
  await expect(p.run()).rejects.toThrow(/Unexpected main preload/)
  expect(p.write).toHaveBeenCalledTimes(1)
})

it('does not replay a write when the renderer disconnects before returning its result', async () => {
  const p = probe()
  p.window.faibots = { invoke() {} }
  p.write.mockImplementation(() => {
    p.ws.onclose()
    return 'saved'
  })
  await expect(p.run()).rejects.toThrow(/renderer disconnected/)
  expect(p.write).toHaveBeenCalledTimes(1)
})

it('rechecks the active document if it changes between readiness and dispatch', async () => {
  const p = probe()
  p.window.faibots = { invoke() {} }
  const send = p.ws.send
  p.ws.send = request => {
    send(request)
    p.location.href = 'about:blank'
  }
  await expect(p.run()).rejects.toThrow(/document changed before dispatch/)
  expect(p.write).not.toHaveBeenCalled()
})
