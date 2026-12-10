import { ArrowLeft, ArrowRight, Search } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { windowMenus, type WindowMenu, type WindowMenuBridge } from '@shared/window-menu'
import { goBack, goForward, navigate, openSettings, toast, useUi } from '../../store/ui'
import './title-bar.css'

export function WindowTitleBar({ api }: { api: WindowMenuBridge }) {
  const canGoBack = useUi(state => state.back.length > 0)
  const canGoForward = useUi(state => state.forward.length > 0)
  const [activeMenu, setActiveMenu] = useState<WindowMenu>()
  const [tabIndex, setTabIndex] = useState(0)
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const previousFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const rememberFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && !event.target.closest('.fai-window-bar')) {
        previousFocus.current = event.target
      }
    }
    document.addEventListener('focusin', rememberFocus)
    return () => document.removeEventListener('focusin', rememberFocus)
  }, [])

  const openMenu = useCallback(async (index: number) => {
    const button = buttons.current[index]
    const menu = windowMenus[index]
    if (!button || !menu) return

    // Native Edit commands operate on the focused control and its original selection.
    if (menu === 'Edit' && previousFocus.current?.isConnected) {
      previousFocus.current.focus({ preventScroll: true })
    }
    setTabIndex(index)
    setActiveMenu(menu)
    const { left, bottom } = button.getBoundingClientRect()
    try {
      await api.open(menu, left, bottom)
    } catch {
      toast('Couldn’t open the ' + menu + ' menu.', 'error')
    } finally {
      setActiveMenu(undefined)
    }
  }, [api])

  useEffect(() => api.onCommand(command => {
    if (document.querySelector('[aria-modal="true"]')) return
    if (command === 'new-chat') navigate({ kind: 'new-chat' })
    else if (command === 'settings') openSettings()
    else if (command === 'commands') useUi.setState({ paletteOpen: true })
  }), [api])

  useEffect(() => {
    const handleShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (document.querySelector('[aria-modal="true"]')) return

      if (!event.altKey && event.key === 'F10') {
        event.preventDefault()
        if (buttons.current.includes(document.activeElement as HTMLButtonElement) && previousFocus.current?.isConnected) {
          previousFocus.current.focus()
        } else {
          setTabIndex(0)
          buttons.current[0]?.focus()
        }
        return
      }

      if (!event.altKey) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        if (event.key === 'ArrowLeft') goBack()
        else goForward()
        return
      }

      const index = windowMenus.findIndex(menu => menu[0]!.toLowerCase() === event.key.toLowerCase())
      if (index >= 0) {
        event.preventDefault()
        void openMenu(index)
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [openMenu])

  const handleMenuKey = (event: KeyboardEvent, index: number) => {
    if (event.key === 'Escape' && previousFocus.current?.isConnected) {
      event.preventDefault()
      previousFocus.current.focus()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      void openMenu(index)
      return
    }

    const last = windowMenus.length - 1
    let next: number
    if (event.key === 'ArrowRight') next = (index + 1) % windowMenus.length
    else if (event.key === 'ArrowLeft') next = (index + last) % windowMenus.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    else return

    event.preventDefault()
    setTabIndex(next)
    buttons.current[next]?.focus()
  }

  return (
    <header className="fai-window-bar" aria-label="Window title bar">
      <div className="fai-window-toolbar">
        <nav role="menubar" aria-label="Application menu" className="fai-window-menu">
          {windowMenus.map((menu, index) => (
            <button
              key={menu}
              ref={element => { buttons.current[index] = element }}
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={activeMenu === menu}
              aria-keyshortcuts={'Alt+' + menu[0]}
              tabIndex={index === tabIndex ? 0 : -1}
              onFocus={() => setTabIndex(index)}
              onKeyDown={event => handleMenuKey(event, index)}
              onMouseDown={event => { if (event.button === 0) event.preventDefault() }}
              onClick={() => void openMenu(index)}
            >
              {menu}
            </button>
          ))}
        </nav>
        <div className="fai-window-history" aria-label="Workspace history">
          <button
            className="fai-window-icon"
            disabled={!canGoBack}
            onClick={goBack}
            aria-label="Back in workspace"
            title="Back (Alt+Left)"
          >
            <ArrowLeft size={15} />
          </button>
          <button
            className="fai-window-icon"
            disabled={!canGoForward}
            onClick={goForward}
            aria-label="Forward in workspace"
            title="Forward (Alt+Right)"
          >
            <ArrowRight size={15} />
          </button>
        </div>
        <button
          className="fai-window-command"
          onClick={() => useUi.setState({ paletteOpen: true })}
          aria-label="Open command menu"
          aria-keyshortcuts="Control+K"
        >
          <Search size={14} aria-hidden />
          <span>Search commands</span>
          <kbd>Ctrl K</kbd>
        </button>
      </div>
    </header>
  )
}
