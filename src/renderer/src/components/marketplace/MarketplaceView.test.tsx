import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { MarketplaceView } from './MarketplaceView'

const listings = vi.hoisted(() => vi.fn())
vi.mock('./useListings', () => ({ useListings: listings }))

it('only announces an empty search after a successful load', () => {
  const empty = { rows: [], loading: false, failures: [], reload: vi.fn() }
  listings.mockReturnValueOnce({ ...empty, failures: [{ label: 'Connections', retry: vi.fn() }] })
  const failed = renderToStaticMarkup(<MarketplaceView />)
  expect(failed).toContain('Retry')
  expect(failed).not.toMatch(/No matches|0 results/)
  expect(failed).toContain('Results may be incomplete')

  listings.mockReturnValueOnce({ ...empty, loading: true })
  expect(renderToStaticMarkup(<MarketplaceView />)).toContain('Checking this workspace')

  listings.mockReturnValueOnce(empty)
  const ready = renderToStaticMarkup(<MarketplaceView />)
  expect(ready).toContain('No matches in this view')
  expect(ready).toContain('0 results')
  expect(ready).not.toContain('Retry')
})
