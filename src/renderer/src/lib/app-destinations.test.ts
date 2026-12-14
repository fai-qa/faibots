import { describe, expect, it } from 'vitest'
import { APP_CATALOG } from './app-catalog'
import { appHome, appToolkit } from './app-destinations'

it('targets the selected toolkit and offers a connection request only for managed accounts', () => {
  const guides = new Set<string>()
  for (const app of APP_CATALOG) {
    const setup = appToolkit(app)
    if (app.route !== 'composio') {
      expect(setup).toBeUndefined()
      continue
    }
    const exceptions = new Map([['onedrive', 'one_drive'], ['microsoft-teams', 'microsoft_teams']])
    const slug = exceptions.get(app.id) ?? app.id.replace('google-', 'google')
    expect(setup?.guide).toBe('https://docs.composio.dev/toolkits/' + slug)
    guides.add(setup!.guide)
    if (app.id === 'shopify') expect(setup?.request).toBeUndefined()
    else expect(setup?.request).toContain(`${app.name} (${slug})`)
  }
  expect(guides.size).toBe(28)
})

describe('marketplace app websites', () => {
  it('opens a distinct HTTPS address for every external service without account or redirect parameters', () => {
    const services = APP_CATALOG.filter(app => app.route !== 'browser')
    const addresses = services.map(({ id }) => {
      const home = appHome(id)
      expect(home, id).toBeDefined()
      const url = new URL(home!)
      expect(url.protocol).toBe('https:')
      expect(home).toBe(`https://${url.hostname}${url.pathname}`)
      return home
    })
    expect(new Set(addresses).size).toBe(services.length)
  })

  it('selects the correct editor on shared hosts and accepts first-party sign-in sites', () => {
    expect(appHome('google-docs')).toBe('https://docs.google.com/document/')
    expect(appHome('google-sheets')).toBe('https://docs.google.com/spreadsheets/')
    expect(appHome('google-slides')).toBe('https://docs.google.com/presentation/')
    expect(appHome('jira')).toBe('https://start.atlassian.com/')
    expect(appHome('outlook')).toBe('https://outlook.cloud.microsoft/')
  })

  it('never turns the local browser, a display name or untrusted text into a URL', () => {
    for (const id of ['browser', '', 'Gmail', 'gmail ', '__proto__', 'constructor', 'github/../../x', 'https://example.com']) {
      expect(appHome(id)).toBeUndefined()
    }
  })
})
