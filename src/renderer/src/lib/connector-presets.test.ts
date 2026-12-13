import { describe, expect, it } from 'vitest'
import { availableBrowserName, BROWSER_PRESET, browserPresetMode } from './connector-presets'

describe('the built-in browser connection', () => {
  const server = BROWSER_PRESET.server
  it('adds an isolated disabled server and preserves the earlier persistent setup', () => {
    expect(server.enabled).toBe(false)
    expect(browserPresetMode(server)).toBe('isolated')
    expect(browserPresetMode({ ...server, args: ['-y', '@playwright/mcp@0.0.83'] })).toBe('persistent')
  })
  it.each([
    { command: 'other-launcher' }, { args: ['-y', '@playwright/mcp@latest'] },
    { args: ['-y', '@playwright/mcp@0.0.83', '--extension'] },
    { args: [...server.args!, '--user-data-dir', 'custom'] }, { env: { NODE_OPTIONS: 'custom' } },
    { cwd: 'custom-workspace' }, { transport: 'http' as const }
  ])('keeps a custom launcher or profile separate from the preset', fields => {
    expect(browserPresetMode({ ...server, ...fields })).toBeUndefined()
  })
  it('recognizes the reviewed configuration by its command and chooses an unused name', () => {
    expect(browserPresetMode({ ...server, ...{ name: 'Team browser' } })).toBe('isolated')
    expect(availableBrowserName([])).toBe('browser')
    expect(availableBrowserName([{ name: 'BROWSER' }])).toBe('Playwright Browser')
    expect(availableBrowserName([{ name: 'browser' }, { name: 'playwright browser' }])).toBe('Playwright Browser 2')
  })
})
