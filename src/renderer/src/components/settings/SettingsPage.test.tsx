import { describe, expect, it } from 'vitest'
import { findSettings } from './SettingsPage'
import { closeSettings, goBack, goForward, navigate, openSettings, useUi } from '../../store/ui'

describe('settings discovery', () => {
  it('keeps section changes in one history entry and remembers the section on a later visit', () => {
    const original = useUi.getState()
    try {
      navigate({ kind: 'conversation', id: 'chat-1' })
      openSettings('providers')
      openSettings('appearance')
      closeSettings()
      expect(useUi.getState().route).toEqual({ kind: 'conversation', id: 'chat-1' })
      goForward()
      expect(useUi.getState().route).toEqual({ kind: 'settings', section: 'appearance' })
      navigate({ kind: 'analytics' })
      goBack()
      expect(useUi.getState().route).toEqual({ kind: 'settings', section: 'appearance' })
      closeSettings()
      openSettings()
      expect(useUi.getState().route).toEqual({ kind: 'settings', section: 'appearance' })
    } finally { useUi.setState(original, true) }
  })

  it('finds business language and account setup without knowing technical labels', () => {
    expect(findSettings('gmail').map((s) => s.id)).toEqual(['connectors'])
    expect(findSettings('google sheets').map((s) => s.id)).toEqual(['connectors'])
    expect(findSettings('figma').map((s) => s.id)).toEqual(['connectors'])
    expect(findSettings('privacy').map((s) => s.id)).toEqual(['permissions'])
    expect(findSettings('codex').map((s) => s.id)).toEqual(['providers'])
    expect(findSettings('unknown setting')).toEqual([])
    expect(findSettings('')).toHaveLength(10)
  })
})
