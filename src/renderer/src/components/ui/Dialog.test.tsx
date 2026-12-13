import { afterEach, describe, expect, it, vi } from 'vitest'
import { useFocusTrap } from './Dialog'

const effects = vi.hoisted(() => ({ cleanup: undefined as undefined | (() => void) }))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useEffect: (effect: () => void | (() => void)) => { effects.cleanup = effect() || undefined }
}))

afterEach(() => { effects.cleanup?.(); effects.cleanup = undefined; vi.unstubAllGlobals() })

function harness(tabIndexes = [0, 0]) {
  const doc = { activeElement: null as unknown }
  const outside = { focus: vi.fn(() => { doc.activeElement = outside }) }
  doc.activeElement = outside
  const controls = tabIndexes.map(tabIndex => {
    const control = { tabIndex, offsetParent: {}, focus: vi.fn(() => { doc.activeElement = control }) }
    return control
  })
  let keydown: ((event: KeyboardEvent) => void) | undefined
  const root = {
    querySelector: vi.fn(() => null),
    querySelectorAll: () => controls,
    focus: vi.fn(() => { doc.activeElement = root }),
    addEventListener: vi.fn((_name, listener) => { keydown = listener }),
    removeEventListener: vi.fn(() => { keydown = undefined })
  }
  vi.stubGlobal('document', doc)
  const close = vi.fn()
  useFocusTrap({ current: root as unknown as HTMLElement }, close)
  const key = (value: string, shiftKey = false) => {
    const event = { key: value, shiftKey, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    keydown?.(event as unknown as KeyboardEvent)
    return event
  }
  return { doc, outside, controls, root, close, key }
}

describe('dialog keyboard containment', () => {
  it('starts on a control and wraps initial Shift+Tab when there are no text inputs', () => {
    const h = harness()
    expect(h.doc.activeElement).toBe(h.controls[0])
    expect(h.key('Tab', true).preventDefault).toHaveBeenCalledOnce()
    expect(h.doc.activeElement).toBe(h.controls[1])
    expect(h.key('Tab').preventDefault).toHaveBeenCalledOnce()
    expect(h.doc.activeElement).toBe(h.controls[0])
  })

  it('keeps keyboard navigation contained when the dialog root has focus', () => {
    const h = harness()
    h.doc.activeElement = h.root
    expect(h.key('Tab', true).preventDefault).toHaveBeenCalledOnce()
    expect(h.doc.activeElement).toBe(h.controls[1])
  })

  it('keeps focus in a temporarily empty dialog', () => {
    const h = harness([])
    expect(h.key('Tab').preventDefault).toHaveBeenCalledOnce()
    expect(h.doc.activeElement).toBe(h.root)
  })

  it('wraps focus through active choices and skips options with a negative tabIndex', () => {
    const h = harness([-1, 0, 0, -1])
    expect(h.doc.activeElement).toBe(h.controls[1])
    h.key('Tab', true)
    expect(h.doc.activeElement).toBe(h.controls[2])
    h.key('Tab')
    expect(h.doc.activeElement).toBe(h.controls[1])
  })

  it('handles Escape and restores the previous focus on cleanup', () => {
    const h = harness()
    const event = h.key('Escape')
    expect(h.close).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    effects.cleanup?.(); effects.cleanup = undefined
    expect(h.root.removeEventListener).toHaveBeenCalledOnce()
    expect(h.doc.activeElement).toBe(h.outside)
  })
})
