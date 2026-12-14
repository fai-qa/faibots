import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppBrandIcon } from '../components/ui/AppBrandIcon'
import { describe, expect, it } from 'vitest'
import { APP_CATALOG, filterApps, isComposioConnection, safeConnectionLabel } from './app-catalog'

describe('app discovery', () => {
  it('combines business categories with case-insensitive task search', () => {
    expect(filterApps(' EMAIL ', 'Communication').map((app) => app.id)).toEqual(['gmail', 'outlook'])
    expect(filterApps('Google', 'Planning').map((app) => app.id)).toEqual(['google-calendar'])
    expect(filterApps('Google', 'Documents').map((app) => app.id)).toEqual(['google-drive', 'google-sheets', 'google-slides', 'google-docs'])
    expect(filterApps('Figma', 'Design').map((app) => app.route)).toEqual(['composio'])
    expect(filterApps(' CRM ', 'Business').map(app => app.id)).toEqual(['salesforce', 'hubspot'])
    expect(filterApps('overdue invoices', 'Business').map(app => app.id)).toEqual(['stripe'])
    expect(filterApps('merge requests', 'Development').map(app => app.id)).toEqual(['gitlab'])
    expect(filterApps('unknown service', 'All apps')).toEqual([])
  })
  it('renders a distinct local logo for every branded app and a generic globe for unknown IDs', () => {
    const logo = (id: string) => renderToStaticMarkup(createElement(AppBrandIcon, { id }))
    const apps = APP_CATALOG.filter(app => app.route !== 'browser')
    const images = apps.map(app => {
      const html = logo(app.id)
      expect(html, app.id).toContain('<img ')
      expect(html).not.toMatch(/src="(?:https?:)?\/\//)
      return html.match(/src="([^"]+)"/)?.[1]
    })
    expect(images).not.toContain(undefined)
    expect(new Set(images).size).toBe(apps.length)
    for (const id of ['browser', '__proto__', 'https://example.org/logo.png', '../github']) {
      expect(logo(id)).toContain('<svg')
    }
  })
  it('matches the exact Composio endpoint rather than a lookalike or credential-bearing URL', () => {
    expect(isComposioConnection({ transport: 'http', url: 'https://connect.composio.dev/mcp/' })).toBe(true)
    for (const url of ['https://connect.composio.dev.evil.test/mcp', 'https://secret@connect.composio.dev/mcp', 'https://connect.composio.dev/mcp?key=secret', 'http://connect.composio.dev/mcp']) {
      expect(isComposioConnection({ transport: 'http', url })).toBe(false)
    }
  })
  it('keeps endpoint credentials, query tokens and local commands out of overview labels', () => {
    expect(safeConnectionLabel({ transport: 'http', url: 'https://user:secret@example.test/mcp/private-token?api_key=hidden' })).toBe('example.test')
    expect(safeConnectionLabel({ transport: 'stdio' })).toBe('Runs on your computer')
    expect(safeConnectionLabel({ transport: 'http', url: 'bad' })).toBe('Remote connection')
  })
})
