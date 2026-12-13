import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ConnectionHealth } from './ConnectionHealth'

describe('connection health', () => {
  const lastDiscovery = { at: Date.UTC(2026, 11, 11, 9), toolCount: 2 }

  it('distinguishes a failed check from the last working tool list', () => {
    const html = renderToStaticMarkup(<ConnectionHealth status={{
      state: 'error', stage: 'discovery', message: 'Restart the server and try again.', lastDiscovery
    }} />)
    expect(html).toContain('role="alert"')
    expect(html).toContain('Couldn’t load the tool list')
    expect(html).toContain('Restart the server and try again.')
    expect(html).toContain('2026-12-11T09:00:00.000Z')
    expect(html).toContain('2 tools discovered then')
  })

  it('explains a first failure without inventing a previous successful check', () => {
    const html = renderToStaticMarkup(<ConnectionHealth status={{
      state: 'error', stage: 'authentication', message: 'Sign in again.'
    }} />)
    expect(html).toContain('Sign-in needs attention')
    expect(html).toContain('No successful tool check recorded this session.')
    expect(html).not.toContain('<time')
  })

  it('keeps a successful zero-tool discovery distinct from a connection that has never started', () => {
    const html = renderToStaticMarkup(<ConnectionHealth status={{
      state: 'ready', toolCount: 0, lastDiscovery: { ...lastDiscovery, toolCount: 0 }
    }} />)
    expect(html).toContain('Last successful check')
    expect(html).not.toContain('role="alert"')
    expect(renderToStaticMarkup(<ConnectionHealth status={{ state: 'stopped' }} />)).toBe('')
  })

  it('identifies a partial discovery when the server has more tool pages', () => {
    const html = renderToStaticMarkup(<ConnectionHealth status={{
      state: 'ready', toolCount: 2, lastDiscovery: { ...lastDiscovery, limited: true }
    }} />)
    expect(html).toContain('The server reported more tools than faibots loaded.')
  })
})
