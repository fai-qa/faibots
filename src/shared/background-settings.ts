import type { AppSettings } from './domain'

export const PAUSE_LABEL = 'Pause schedules and workflow webhooks'
export const COMPANION_LABEL = 'Show fai on desktop'
export type CompanionMode = 'always' | 'auto' | 'off'
export const COMPANION_MODES: { value: CompanionMode; label: string }[] = [
  { value: 'always', label: 'Always' },
  { value: 'auto', label: 'During activity' },
  { value: 'off', label: 'Off' }
]

/** Preserve the original activity switch for existing profiles. Pinning is opt-in. */
export function companionMode(background: AppSettings['background']): CompanionMode {
  if (background.activityCompanion === false) return 'off'
  return background.companionPinned === true ? 'always' : 'auto'
}

export function companionFields(mode: CompanionMode) {
  return { activityCompanion: mode !== 'off', companionPinned: mode === 'always' }
}

export const PAUSE_NOTICE = 'Schedules and workflow webhooks are paused for all bots. Run now and enabled routine webhooks still work.'

export function validWebhookPort(port: number) {
  return Number.isInteger(port) && port >= 1024 && port <= 65535
}

export type SettingsPatch = Omit<Partial<AppSettings>, 'background' | 'webhooks'> & {
  background?: Partial<AppSettings['background']>
  webhooks?: Partial<AppSettings['webhooks']>
}

const switches = new Set(['keepRunning', 'openAtLogin', 'activityCompanion', 'companionPinned', 'activityPreviews', 'routinesPaused'])

/** Resolve only the supplied fields against the latest settings, never the view that opened the switch. */
export function settingsFields(current: AppSettings, patch: SettingsPatch): Partial<AppSettings> {
  const { background, webhooks, ...rest } = patch
  const fields: Partial<AppSettings> = rest
  if (Object.hasOwn(patch, 'background')) {
    if (!background || typeof background !== 'object' || Array.isArray(background) ||
        Object.entries(background).some(([key, value]) => !switches.has(key) || typeof value !== 'boolean'))
      throw new Error('Invalid background setting.')
    fields.background = { ...current.background, ...background }
  }
  if (Object.hasOwn(patch, 'webhooks')) {
    if (!webhooks || typeof webhooks !== 'object' || Array.isArray(webhooks) ||
        Object.keys(webhooks).some(key => key !== 'enabled' && key !== 'port') ||
        (Object.hasOwn(webhooks, 'enabled') && typeof webhooks.enabled !== 'boolean'))
      throw new Error('Invalid webhook setting.')
    const next = { ...current.webhooks, ...webhooks }
    if (!validWebhookPort(next.port))
      throw new Error('The webhook port must be a number from 1024 to 65535')
    fields.webhooks = next
  }
  return fields
}
