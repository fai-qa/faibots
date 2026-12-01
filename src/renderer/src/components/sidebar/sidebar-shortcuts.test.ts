import { afterEach, describe, expect, it, vi } from 'vitest'
const effects = vi.hoisted(() => ({ cleanup: undefined as undefined | (() => void) }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), useEffect: (effect: () => (() => void) | void) => { effects.cleanup = effect() || undefined } }))
import { useGlobalHotkeys } from '../../lib/hotkeys'
import { useUi } from '../../store/ui'

afterEach(() => { effects.cleanup?.(); effects.cleanup = undefined; vi.unstubAllGlobals(); useUi.setState({ compactSidebar: false, sidebarOverlayOpen: false }) })

describe('sidebar keyboard shortcut', () => {
  function harness(width: number, modal = false) {
    let keydown: ((event: KeyboardEvent) => void) | undefined
    vi.stubGlobal('window', { innerWidth: width, addEventListener: (_: string, listener: typeof keydown) => { keydown = listener }, removeEventListener: () => { keydown = undefined } })
    vi.stubGlobal('document', { querySelector: () => modal ? {} : null })
    useGlobalHotkeys()
    return () => {
      const event = { code: 'KeyB', ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, preventDefault: vi.fn() }
      keydown?.(event as unknown as KeyboardEvent)
      return event
    }
  }

  it('toggles the persistent rail from a project or chat and suppresses the default browser action', () => {
    const press = harness(1000)
    useUi.setState({ route: { kind: 'project', id: 'project' }, compactSidebar: false })
    expect(press().preventDefault).toHaveBeenCalledOnce()
    expect(useUi.getState().compactSidebar).toBe(true)
    useUi.setState({ route: { kind: 'conversation', id: 'chat' } })
    press()
    expect(useUi.getState().compactSidebar).toBe(false)
  })

  it('opens narrow navigation and does not alter sidebar preference underneath another modal', () => {
    const press = harness(600)
    press()
    expect(useUi.getState().sidebarOverlayOpen).toBe(true)
    expect(useUi.getState().compactSidebar).toBe(false)
    effects.cleanup?.()
    const blocked = harness(1000, true)
    expect(blocked().preventDefault).not.toHaveBeenCalled()
    expect(useUi.getState().compactSidebar).toBe(false)
  })
})
