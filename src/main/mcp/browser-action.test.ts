import { expect, it } from 'vitest'
import { browserActionSummary } from './browser-action'

it('shows the destination origin while keeping private URL parts out of the summary', () => {
  expect(browserActionSummary('browser_navigate', { url: 'https://name:pass@example.org/orders?token=private#details' }))
    .toBe('Open a page on https://example.org')
  expect(browserActionSummary('browser_navigate', { url: 'data:text/plain,private' })).toBe('Open the requested browser address')
})

it('distinguishes typing from submitting and keeps entered text in the full request', () => {
  const field = { element: 'Order search', text: 'private order number' }
  expect(browserActionSummary('browser_type', field)).toBe('Type text in “Order search”')
  expect(browserActionSummary('browser_type', { ...field, submit: true })).toBe('Type and submit text in “Order search”')
  expect(browserActionSummary('browser_click', {})).toBe('Click the selected element')
  expect(browserActionSummary('unknown_tool', {})).toBeUndefined()
})
