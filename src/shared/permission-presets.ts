import type { AppSettings, Bot, PermissionMode } from './domain'

export const PERMISSION_PRESETS = ['configured', 'review', 'explore'] as const
export const CONNECTOR_DEFAULT_PERMISSION = 'ask'
export type PermissionPreset = typeof PERMISSION_PRESETS[number]

export const PERMISSION_PRESET_LABELS: Record<PermissionPreset, string> = {
  configured: 'Configured tools',
  review: 'Review actions',
  explore: 'Explore only'
}

// These operations read existing information or continue the current conversation.
// Treat unknown tools (including connectors) as actions until their effects are known.
const observationTools = new Set([
  'read_file', 'list_dir', 'web_fetch', 'recall_memory', 'skill', 'ask_user', 'pass_turn',
  'list_bots', 'read_project_result', 'read_handoff', 'group_work_snapshot', 'assignment_status',
  'wait_for_assignment', 'list_routines', 'list_dashboard_cards'
])

type Preferences = Pick<AppSettings, 'permissionPreset' | 'botPermissionPresets' | 'toolPermissions'>
type BotPermissions = Pick<Bot, 'id' | 'toolPermissions'>

export function activePermissionPreset(settings: Preferences, botId?: string): PermissionPreset {
  const global = settings.permissionPreset ?? 'configured'
  const local = botId ? settings.botPermissionPresets?.[botId] ?? 'configured' : 'configured'
  return PERMISSION_PRESETS.indexOf(local) > PERMISSION_PRESETS.indexOf(global) ? local : global
}

export function permissionLimit(preset: PermissionPreset, name: string): 'ask' | 'never' | undefined {
  if (preset === 'configured' || observationTools.has(name)) return undefined
  return preset === 'explore' ? 'never' : 'ask'
}

export function resolveToolAccess(settings: Preferences, bot: BotPermissions | undefined, name: string, fallback: PermissionMode) {
  const configured = bot?.toolPermissions[name] ?? settings.toolPermissions[name] ?? fallback
  const limit = permissionLimit(activePermissionPreset(settings, bot?.id), name)
  const mode: PermissionMode = configured === 'never' || limit === 'never' ? 'never' : limit ?? configured
  return { mode, limit }
}
