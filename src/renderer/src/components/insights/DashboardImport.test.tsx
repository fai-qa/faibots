import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { installTestDom } from '../chat/test-dom'
import { DashboardImport } from './DashboardImport'

const invoke = vi.hoisted(() => vi.fn(async () => ({ id: 'sample-chart' })))
vi.mock('../../lib/bridge', () => ({ invoke, errorMessage: String }))

it('loads the fictional Doha sample, recalculates with the editable filter, and saves only on request', async () => {
  const dom = installTestDom()
  const createElement = dom.createElement.bind(dom)
  const create = vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const el = createElement(tag)
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') })
    return el
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(host)
  const close = vi.fn()
  const click = async (name: string) => {
    const button = [...document.body.querySelectorAll('button')].find(b => b.textContent === name || b.getAttribute('aria-label') === name)
    expect(button, name).toBeDefined()
    await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  }
  try {
    await act(async () => root.render(<DashboardImport onClose={close} />))
    await click('Load sample data')
    expect(document.body.textContent).toContain('Sample data · weekly-deliveries.csv')
    expect(document.body.textContent).toContain('4 of 8 rows')
    expect(document.body.textContent).toContain('98% · 196 delivered of 200 planned')
    await click('Remove filter 1')
    expect(document.body.textContent).toContain('8 of 8 rows')
    expect(document.body.textContent).toContain('98.2% · 324 delivered of 330 planned')
    expect(invoke).not.toHaveBeenCalled()
    await click('Publish to dashboard')
    expect(invoke).toHaveBeenCalledExactlyOnceWith('dashboard:add', expect.objectContaining({
      title: 'Sample weekly deliveries',
      content: expect.objectContaining({ importInfo: expect.objectContaining({ source: 'Sample data · weekly-deliveries.csv', matchedRows: 8 }) })
    }))
    expect(close).toHaveBeenCalledOnce()
  } finally {
    await act(async () => root.unmount())
    host.parentNode?.removeChild(host)
    create.mockRestore()
  }
})
