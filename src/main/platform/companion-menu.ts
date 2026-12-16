import type { Menu, MenuItemConstructorOptions } from 'electron'
import { COMPANION_LABEL, COMPANION_MODES, type CompanionMode } from '@shared/background-settings'

export interface CompanionControls {
  getMode(): CompanionMode
  setMode(mode: CompanionMode): void
}

export function companionChoices(controls: CompanionControls): MenuItemConstructorOptions[] {
  const current = controls.getMode()
  return COMPANION_MODES.map<MenuItemConstructorOptions>(({ value, label }) => ({
    id: 'show-fai-' + value,
    type: 'radio',
    label,
    checked: current === value,
    click: () => controls.setMode(value)
  }))
}

export function companionMenu(controls: CompanionControls): MenuItemConstructorOptions {
  return { id: 'show-fai', label: COMPANION_LABEL, submenu: companionChoices(controls) }
}

/** The View menu survives settings changes. Electron clears the other radios in the group. */
export function syncCompanionMenu(menu: Pick<Menu, 'getMenuItemById'>, mode: CompanionMode) {
  const selected = menu.getMenuItemById('show-fai-' + mode)
  if (selected) selected.checked = true
}
