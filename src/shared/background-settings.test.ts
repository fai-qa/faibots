import { expect, it } from 'vitest'
import type { AppSettings } from './domain'
import { companionFields, companionMode, COMPANION_MODES, settingsFields } from './background-settings'

const background = { keepRunning: true, openAtLogin: false, routinesPaused: true, activityPreviews: false }
const settings = { background } as AppSettings

it('keeps existing desktop preferences and never opts older profiles into an idle launcher', () => {
  expect(companionMode(background)).toBe('auto')
  expect(companionMode({ ...background, activityCompanion: true })).toBe('auto')
  expect(companionMode({ ...background, activityCompanion: false, companionPinned: true })).toBe('off')
})

it('changes only the two visibility flags and rejects malformed preferences', () => {
  for (const { value } of COMPANION_MODES) {
    const patch = settingsFields(settings, { background: companionFields(value) })
    expect(companionMode(patch.background!)).toBe(value)
    expect(patch.background).toMatchObject(background)
  }
  expect(() => settingsFields(settings, { background: { companionPinned: 'yes' as unknown as boolean } })).toThrow('Invalid background')
})
