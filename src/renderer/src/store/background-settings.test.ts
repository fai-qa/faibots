import { afterEach, expect, it, vi } from 'vitest'
import type { AppSettings } from '@shared/domain'
import { saveSettings } from './actions'
import { useData } from './data'
import { useUi } from './ui'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../lib/bridge', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/bridge')>(), invoke
}))

afterEach(() => {
  useData.setState({ settings: null })
  useUi.setState({ toasts: [] })
  vi.useRealTimers()
})

it.each(['success', 'failure'])('keeps a newer pause after a late settings %s', async outcome => {
  vi.useFakeTimers()
  const background = { activityPreviews: true, routinesPaused: false, keepRunning: false, openAtLogin: false }
  useData.setState({ settings: { background } as AppSettings })
  let resolve!: (value: AppSettings) => void
  let reject!: (error: Error) => void
  invoke.mockReturnValueOnce(new Promise<AppSettings>((ok, fail) => { resolve = ok; reject = fail }))
  const saving = saveSettings({ background: { activityPreviews: false } })
  expect(useData.getState().settings?.background.routinesPaused).toBe(false)
  const saved = { ...background, activityPreviews: false }
  const latest = { ...saved, routinesPaused: true }
  useData.setState({ settings: { background: latest } as AppSettings })
  if (outcome === 'success') resolve({ background: saved } as AppSettings)
  else reject(new Error('Settings could not be saved'))
  await saving
  expect(useData.getState().settings?.background).toEqual(latest)
})
