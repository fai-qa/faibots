import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { navigate, toggleSidebar, useUi } from '../../store/ui'
import { Sidebar } from './Sidebar'

vi.mock('../../store/ui', async (original) => {
  const module = await original<typeof import('../../store/ui')>()
  return { ...module, useUi: Object.assign(
    (selector: (state: ReturnType<typeof module.useUi.getState>) => unknown) => selector(module.useUi.getState()), module.useUi
  ) }
})

afterEach(() => { vi.unstubAllGlobals(); useUi.setState({ compactSidebar: false, sidebarOverlayOpen: false }) })

describe('sidebar navigation controls', () => {
  it('has a discoverable button in both expanded and compact desktop states', () => {
    vi.stubGlobal('window', { innerWidth: 1000 })
    useUi.setState({ compactSidebar: false })
    expect(renderToStaticMarkup(<Sidebar />)).toContain('Collapse sidebar')
    toggleSidebar()
    const compact = renderToStaticMarkup(<Sidebar />)
    expect(compact).toContain('Expand sidebar')
    expect(compact).toContain('aria-expanded="false"')
    expect(compact).toContain('aria-controls="main-sidebar-navigation"')
    toggleSidebar()
    expect(useUi.getState().compactSidebar).toBe(false)
  })

  it('uses a temporary narrow-window drawer without changing the desktop preference', () => {
    vi.stubGlobal('window', { innerWidth: 600 })
    useUi.setState({ compactSidebar: false, sidebarOverlayOpen: false })
    expect(renderToStaticMarkup(<Sidebar />)).toContain('Expand sidebar')
    toggleSidebar()
    expect(useUi.getState().sidebarOverlayOpen).toBe(true)
    expect(useUi.getState().compactSidebar).toBe(false)
    expect(renderToStaticMarkup(<Sidebar />)).toContain('aria-label="Navigation"')
    navigate({ kind: 'home' })
    expect(useUi.getState().sidebarOverlayOpen).toBe(false)
  })
})
