import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AppsDirectory, ComposioConnection } from './AppsDirectory'

describe('app setup disclosure', () => {
  it('provides app search/categories and does not pretend account access is already authorized', () => {
    const html = renderToStaticMarkup(<AppsDirectory onManage={() => {}} />)
    expect(html).toContain('Search apps')
    expect(html).toContain('App categories')
    expect(html).toContain('Explore Gmail')
    expect(html).toContain('Service access is authorized separately')
    expect(html).not.toContain('Connection ready')
  })
  it('makes personal sign-in and service authorization explicit before starting OAuth', () => {
    const html = renderToStaticMarkup(<ComposioConnection />)
    expect(html).toContain('Sign in to Composio')
    expect(html).toContain('does not mean Gmail, Slack or another app is authorized')
    expect(html).toContain('Disconnect removes local sign-in')
  })
})
