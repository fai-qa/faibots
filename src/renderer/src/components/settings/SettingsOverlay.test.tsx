import { describe, expect, it } from 'vitest'
import { findSettings } from './SettingsOverlay'

describe('settings discovery', () => {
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
