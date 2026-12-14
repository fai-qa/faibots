import { join } from 'node:path'
import type { AppSettings } from '@shared/domain'
import { nameSharingAfter } from '@shared/profile-name'
import { PERMISSION_PRESETS } from '@shared/permission-presets'
import { validWebhookPort } from '@shared/background-settings'
import type { SettingsRepo } from '../contracts'
import { parseJson, type Db } from './db'

export function defaultSettings(homeDir: string, userName = '', workspaceRoot = join(homeDir, 'faibots', 'workspaces')): AppSettings {
  return {
    theme: 'system',
    botColorInChat: false,
    defaultModel: null,
    toolPermissions: {},
    workspaceRoot,
    notifications: { enabled: true, sound: true },
    compactAt: 0.7,
    userName,
    shareNameWithModels: false,
    // Off by default: closing the window quits, as people expect. Routines ask to turn it on.
    background: { keepRunning: false, openAtLogin: false, routinesPaused: false, activityCompanion: true, activityPreviews: true },
    webhooks: { enabled: false, port: DEFAULT_WEBHOOK_PORT }
  }
}

/** Unassigned in IANA's registry and rarely used by local dev servers. */
export const DEFAULT_WEBHOOK_PORT = 47821

const THEMES: AppSettings['theme'][] = ['system', 'light', 'dark']

function validate(s: AppSettings): void {
  if (s.permissionPreset !== undefined && !PERMISSION_PRESETS.includes(s.permissionPreset))
    throw new Error('Unknown permission mode')
  if (s.botPermissionPresets !== undefined && (!s.botPermissionPresets || typeof s.botPermissionPresets !== 'object' ||
      Array.isArray(s.botPermissionPresets) || Object.values(s.botPermissionPresets).some(mode => !PERMISSION_PRESETS.includes(mode))))
    throw new Error('Unknown bot permission mode')
  if (s.hiddenWorkspaceModules !== undefined && (!Array.isArray(s.hiddenWorkspaceModules) || s.hiddenWorkspaceModules.length > 100 ||
      s.hiddenWorkspaceModules.some(name => typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(name))))
    throw new Error('Invalid workspace module list')
  if (!THEMES.includes(s.theme)) throw new Error(`Unknown theme "${s.theme}"`)
  if (!(s.compactAt >= 0.1 && s.compactAt <= 0.95)) throw new Error('compactAt must be between 0.1 and 0.95')
  if (!s.workspaceRoot.trim()) throw new Error('Workspace folder cannot be empty')
  if (!validWebhookPort(s.webhooks.port)) {
    throw new Error('The webhook port must be a number from 1024 to 65535')
  }
}

export function createSettingsRepo(db: Db, defaults: AppSettings): SettingsRepo {
  const read = db.prepare('select data from settings where id = 1')
  const write = db.prepare('insert into settings (id, data) values (1, ?) on conflict (id) do update set data = excluded.data')

  // Seed on first run so the stored workspace folder stays put even if the home folder changes.
  if (!read.get()) write.run(JSON.stringify(defaults))

  const get = (): AppSettings => {
    const stored = parseJson<Partial<AppSettings>>(read.get()?.['data'], {})
    // Defaults first, so keys added in later versions get a value.
    return {
      ...defaults,
      ...stored,
      notifications: { ...defaults.notifications, ...stored.notifications },
      toolPermissions: { ...stored.toolPermissions },
      background: { ...defaults.background, ...stored.background },
      webhooks: { ...defaults.webhooks, ...stored.webhooks }
    }
  }

  return {
    get,
    update(patch) {
      const current = get()
      const next: AppSettings = { ...current, ...patch, shareNameWithModels: nameSharingAfter(current, patch) }
      validate(next)
      write.run(JSON.stringify(next))
      return next
    }
  }
}
