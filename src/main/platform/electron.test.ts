import { expect, it, vi } from 'vitest'
import { notify } from './electron'

const shown = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  Notification: class {
    static isSupported() { return true }
    constructor(private options: unknown) {}
    on() {}
    show() { shown(this.options) }
  }
}))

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
