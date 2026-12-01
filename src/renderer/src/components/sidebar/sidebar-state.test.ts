import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules() })

describe('sidebar preference persistence', () => {
  it('restores the compact rail after restarting without persisting a temporary drawer', async () => {
    vi.resetModules(); vi.useFakeTimers()
    const values = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value)
    })
    vi.stubGlobal('window', { innerWidth: 1000 })
    const first = await import('../../store/ui')
    first.toggleSidebar()
    first.useUi.setState({ sidebarOverlayOpen: true })
    await vi.advanceTimersByTimeAsync(301)
    const persisted = JSON.parse(values.get('faibots.ui.v1')!)
    expect(persisted.compactSidebar).toBe(true)
    expect(persisted).not.toHaveProperty('sidebarOverlayOpen')
    vi.resetModules()
    const reopened = await import('../../store/ui')
    expect(reopened.useUi.getState().compactSidebar).toBe(true)
    expect(reopened.useUi.getState().sidebarOverlayOpen).toBe(false)
  })
})
