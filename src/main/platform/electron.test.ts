import { expect, it, vi } from 'vitest'
import { isChatWindowFocused, notify } from './electron'

const shown = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  Notification: class {
    static isSupported() { return true }
    constructor(private options: unknown) {}
    on() {}
    show() { shown(this.options) }
  }
}))

it('suppresses notifications only for a visible, focused chat even when Windows reports stale focus', () => {
  const active = { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocused: () => true }
  expect(isChatWindowFocused(active)).toBe(true)
  expect(isChatWindowFocused({ ...active, isMinimized: () => true })).toBe(false)
  expect(isChatWindowFocused({ ...active, isVisible: () => false })).toBe(false)
  expect(isChatWindowFocused({ ...active, isFocused: () => false })).toBe(false)
  expect(isChatWindowFocused({ ...active, isDestroyed: () => true })).toBe(false)
  expect(isChatWindowFocused(null)).toBe(false)
})

it('keeps urgent approval notifications silent when sound is disabled', () => {
  const input = { title: 'Approval', body: 'Review the request' }
  notify({ ...input, urgent: true, sound: false })
  notify({ ...input, urgent: true, sound: true })
  notify({ ...input, urgent: false, sound: true })
  expect(shown.mock.calls.map(([options]) => options)).toMatchObject([
    { urgency: 'critical', silent: true },
    { urgency: 'critical', silent: false },
    { urgency: 'normal', silent: true }
  ])
})
