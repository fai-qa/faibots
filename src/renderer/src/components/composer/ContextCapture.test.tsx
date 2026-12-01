import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installTestDom } from '../chat/test-dom'
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), attach: vi.fn(), close: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: (e: unknown) => e instanceof Error ? e.message : String(e) }))
import { ContextCapture } from './ContextCapture'

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes }); return { resolve, promise } }
const listed = { token: 'list-token', name: 'Fictional window', image: 'data:image/png;base64,bGlzdA==', width: 480, height: 300 }
const selected = { ...listed, token: 'selected-token', image: 'data:image/png;base64,c2VsZWN0ZWQ=', width: 2400, height: 1500 }
let root: Root | undefined, host: HTMLDivElement
beforeEach(async () => {
  const dom = installTestDom(), create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const el = create(tag)
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') })
    if (tag === 'input') Object.defineProperty(el, 'type', { get: () => el.getAttribute('type') ?? '', set: value => el.setAttribute('type', value) })
    return el
  })
  mocks.invoke.mockReset(); mocks.attach.mockReset(); mocks.close.mockReset()
  mocks.invoke.mockImplementation(async (channel: string) => channel === 'capture:previews' ? [listed] : channel === 'capture:select' ? selected : channel === 'capture:save' ? { path: 'reviewed.png' } : undefined)
  host = document.createElement('div'); document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client'); root = createRoot(host)
})
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; host.parentNode?.removeChild(host); vi.useRealTimers(); vi.restoreAllMocks() })
async function render() { await act(async () => root!.render(<ContextCapture onClose={mocks.close} onAttach={mocks.attach} />)) }
const button = (label: string) => [...document.body.querySelectorAll('button')].find(el => el.textContent === label)!
async function click(label: string) { expect(button(label).hasAttribute('disabled')).toBe(false); await act(async () => { button(label).dispatchEvent(new MouseEvent('click', { bubbles: true })) }) }
async function choose() { const el = document.body.querySelector('select')!; await act(async () => { el.value = listed.token; el.dispatchEvent(new Event('change', { bubbles: true })) }) }
async function input(label: string, value: string) { const el = [...document.body.querySelectorAll('input')].find(el => el.getAttribute('aria-label') === label)!; await act(async () => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })) }) }

describe('Capture review and recovery', () => {
  it('keeps attachment actions outside the scrollable image and crop body in the real dialog', async () => {
    await render(); await choose()
    const dialog = document.body.querySelector('[role="dialog"]')!
    const footer = dialog.querySelector('footer')!
    const body = dialog.querySelector('.scroll-y')!
    expect(footer).not.toBeNull(); expect(body).not.toBeNull()
    expect(footer.parentNode).toBe(dialog)
    expect(body.parentNode).toBe(dialog)
    expect(body.contains(document.body.querySelector('img'))).toBe(true)
    expect(body.contains(document.body.querySelector('fieldset'))).toBe(true)
    expect(body.contains(footer)).toBe(false)
    expect(footer.contains(button('Cancel'))).toBe(true)
    expect(footer.contains(button('Attach capture'))).toBe(true)
    const width = [...document.body.querySelectorAll('input')].find(el => el.getAttribute('aria-label') === 'Width')!
    width.focus(); expect(document.activeElement).toBe(width)
    button('Cancel').focus(); expect(document.activeElement).toBe(button('Cancel'))
    await click('Cancel')
    expect(mocks.close).toHaveBeenCalledOnce()
    expect(mocks.attach).not.toHaveBeenCalled()
  })

  it('recovers from a failed list and keeps attaching disabled until selected pixels arrive', async () => {
    mocks.invoke.mockRejectedValueOnce(new Error('Capture unavailable'))
    await render(); expect(document.body.textContent).toContain('Capture unavailable')
    await click('Refresh list')
    const pending = deferred<typeof selected>(); mocks.invoke.mockImplementationOnce(() => pending.promise)
    await choose()
    expect(document.body.textContent).toContain('Capturing selected image')
    expect(button('Attach capture').hasAttribute('disabled')).toBe(true)
    expect(document.body.querySelector('img')).toBeNull()
    await act(async () => { pending.resolve(selected) })
    expect(document.body.textContent).toContain('2400 × 1500')
    expect(document.body.querySelector('img')?.getAttribute('src')).toBe(selected.image)
    expect(mocks.attach).not.toHaveBeenCalled()
  })

  it('accepts a numeric keyboard crop and attaches the reviewed token only on request', async () => {
    await render(); await choose()
    await input('Left (x)', '10'); await input('Top (y)', '20'); await input('Width', '400'); await input('Height', '300')
    expect(button('Attach capture').hasAttribute('disabled')).toBe(false)
    await click('Attach capture')
    expect(mocks.invoke).toHaveBeenCalledWith('capture:save', { token: selected.token, region: { x: 10, y: 20, width: 400, height: 300 } })
    expect(mocks.attach).toHaveBeenCalledExactlyOnceWith('reviewed.png')
    expect(mocks.close).toHaveBeenCalledOnce()
    expect(mocks.invoke.mock.calls.filter(([name]) => name === 'capture:select')).toHaveLength(1)
  })

  it('blocks empty or out-of-bounds crops and can restore the full image', async () => {
    await render(); await choose(); await input('Width', '')
    expect(button('Attach capture').hasAttribute('disabled')).toBe(true)
    expect(document.body.textContent).toContain('Enter whole pixels')
    await input('Width', '2401'); expect(button('Attach capture').hasAttribute('disabled')).toBe(true)
    await click('Use full image'); await click('Attach capture')
    expect(mocks.invoke).toHaveBeenCalledWith('capture:save', { token: selected.token, region: undefined })
  })

  it('makes expiry explicit and refreshes the selected source before another attach', async () => {
    vi.useFakeTimers(); vi.setSystemTime(1000)
    mocks.invoke.mockImplementation(async (name: string) => name === 'capture:previews' ? [listed] : name === 'capture:select' ? { ...selected, expiresAt: Date.now() + 120_000 } : undefined)
    await render(); await choose()
    await act(async () => { vi.advanceTimersByTime(120_000) })
    expect(document.body.textContent).toContain('Capture expired')
    expect(button('Attach capture').hasAttribute('disabled')).toBe(true)
    await click('Refresh image')
    expect(mocks.invoke).toHaveBeenLastCalledWith('capture:select', { token: selected.token })
    expect(button('Attach capture').hasAttribute('disabled')).toBe(false)
  })

  it('ignores a late selection after the dialog unmounts and discards capture data', async () => {
    await render()
    const pending = deferred<typeof selected>(); mocks.invoke.mockImplementationOnce(() => pending.promise)
    await choose()
    await act(async () => { root!.unmount(); root = undefined })
    await act(async () => { pending.resolve(selected) })
    expect(mocks.invoke).toHaveBeenCalledWith('capture:discard', undefined)
    expect(mocks.attach).not.toHaveBeenCalled(); expect(mocks.close).not.toHaveBeenCalled()
  })

  it('surfaces a server-side expiry and keeps the image available for refresh', async () => {
    await render(); await choose(); mocks.invoke.mockRejectedValueOnce(new Error('Capture expired. Refresh the image before attaching it.'))
    await click('Attach capture')
    expect(button('Attach capture').hasAttribute('disabled')).toBe(true)
    expect(button('Refresh image').hasAttribute('disabled')).toBe(false)
    expect(mocks.attach).not.toHaveBeenCalled()
  })

  it('keeps refresh available after a transient refresh failure without attaching stale pixels', async () => {
    await render(); await choose(); mocks.invoke.mockRejectedValueOnce(new Error('Capture is temporarily unavailable'))
    await click('Refresh image')
    expect(document.body.textContent).toContain('temporarily unavailable')
    expect(button('Attach capture').hasAttribute('disabled')).toBe(true)
    expect(document.body.querySelector('img')?.getAttribute('src')).toBe(selected.image)
    await click('Refresh image')
    expect(button('Attach capture').hasAttribute('disabled')).toBe(false)
  })

  it('maps a pointer drag to source pixels and clamps an end outside the image', async () => {
    await render(); await choose()
    const img = document.body.querySelector('img')!
    Object.defineProperty(img, 'getBoundingClientRect', { value: () => ({ left: 0, top: 0, width: 240, height: 150 }) })
    const pointer = (type: string, clientX: number, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, button: 0 })
      // The shared lightweight DOM has no pointer-coordinate constructor fields.
      Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY }, pointerId: { value: 1 } })
      return event
    }
    await act(async () => { img.dispatchEvent(pointer('pointerdown', 10, 20)) })
    await act(async () => { img.dispatchEvent(pointer('pointerup', 300, 200)) })
    await click('Attach capture')
    expect(mocks.invoke).toHaveBeenCalledWith('capture:save', { token: selected.token, region: { x: 100, y: 200, width: 2300, height: 1300 } })
  })

  it('keeps cancel and another attach disabled while a reviewed image is being saved', async () => {
    await render(); await choose()
    const pending = deferred<{ path: string }>(); mocks.invoke.mockImplementationOnce(() => pending.promise)
    await click('Attach capture')
    expect(button('Attach capture').hasAttribute('disabled')).toBe(true)
    expect(button('Cancel').hasAttribute('disabled')).toBe(true)
    expect(document.body.textContent).toContain('Attaching reviewed image')
    await act(async () => { pending.resolve({ path: 'reviewed.png' }) })
    expect(mocks.attach).toHaveBeenCalledOnce()
  })
})
