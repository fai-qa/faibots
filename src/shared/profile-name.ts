import type { AppSettings } from './domain'

type NameSettings = Pick<AppSettings, 'userName' | 'shareNameWithModels'>

export function nameForModels(settings: NameSettings): string {
  return settings.shareNameWithModels === true ? settings.userName.trim() : ''
}

/** A delayed click must never share an edited name or restore an earlier one. */
export function nameSharingAfter(current: NameSettings, patch: Partial<NameSettings>): boolean {
  if (Object.hasOwn(patch, 'userName') && typeof patch.userName !== 'string')
    throw new Error('Enter a name or leave it blank.')
  if (Object.hasOwn(patch, 'shareNameWithModels')) {
    if (patch.shareNameWithModels === false) return false
    if (patch.shareNameWithModels !== true || !patch.userName?.trim() || patch.userName !== current.userName)
      throw new Error('Check the saved name before turning on sharing.')
    return true
  }
  return current.shareNameWithModels === true && (patch.userName === undefined || patch.userName === current.userName)
}
