import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { installTestDom } from '../chat/test-dom'
import { DashboardImport } from './DashboardImport'

const invoke = vi.hoisted(() => vi.fn<(channel: string, req?: unknown) => Promise<unknown>>())
vi.mock('../../lib/bridge', () => ({ invoke, errorMessage: String }))

async function withImporter(run: (click: (name: string) => Promise<void>, close: () => void) => Promise<void>) {
  invoke.mockReset().mockResolvedValue({ id: 'sample-chart' })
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
    await run(click, close)
  } finally {
    await act(async () => root.unmount())
    host.parentNode?.removeChild(host)
    create.mockRestore()
  }
}

it('loads the fictional Doha sample, recalculates with the editable filter, and saves only on request', async () => {
  await withImporter(async (click, close) => {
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
  })
})

it('does not carry a private filename into the title of a different import', async () => {
  await withImporter(async click => {
    invoke.mockResolvedValueOnce({ token: 'prior', filename: 'PrivateClient.csv', text: 'A,B\nx,1' })
    await click('Link a CSV file')
    await click('Change file')
    invoke.mockResolvedValueOnce({ token: 'new', filename: 'Monthly.csv', text: 'A,B\ny,2' })
    await click('Link a CSV file')
    await click('Publish to dashboard')
    expect(invoke).toHaveBeenLastCalledWith('dashboard:add-linked', expect.objectContaining({ token: 'new', title: 'Monthly' }))
    expect(JSON.stringify(invoke.mock.calls.at(-1))).not.toContain('PrivateClient')
  })
})

it('uses an explicit local-file grant and sends just its mapping when publishing the linked chart', async () => {
  await withImporter(async (click, close) => {
    invoke.mockResolvedValueOnce(null)
    await click('Link a CSV file')
    expect(document.body.textContent).toContain('once a minute')
    expect(document.body.textContent).not.toContain('Chart preview')
    invoke.mockResolvedValueOnce({ token: 'approved-file', filename: 'weekly.csv', text: 'Week,Count\nOne,15\nTwo,24' })
    await click('Link a CSV file')
    expect(document.body.textContent).toContain('weekly.csv')
    expect(document.body.textContent).toContain('Published reports keep their saved values.')
    expect(invoke.mock.calls.map(call => call[0])).toEqual(['dashboard:choose-csv', 'dashboard:choose-csv'])
    await click('Publish to dashboard')
    expect(invoke).toHaveBeenLastCalledWith('dashboard:add-linked', {
      token: 'approved-file', title: 'weekly', includeFilterValues: true,
      mapping: { category: 0, values: [1], aggregation: 'sum', filters: [], decimalMark: 'point' }
    })
    expect(close).toHaveBeenCalledOnce()
  })
})
