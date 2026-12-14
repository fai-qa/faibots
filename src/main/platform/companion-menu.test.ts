import { expect, it, vi } from 'vitest'
import type { Menu, MenuItem, MenuItemConstructorOptions } from 'electron'
import { COMPANION_LABEL, COMPANION_MODES, type CompanionMode } from '@shared/background-settings'
import { companionMenu, syncCompanionMenu } from './companion-menu'

it('builds mutually exclusive desktop choices and uses the current preference on each rebuild', () => {
  let mode: CompanionMode = 'auto'
  const controls = { getMode: () => mode, setMode: (next: CompanionMode) => { mode = next } }
  const menu = companionMenu(controls)
  expect(menu.label).toBe(COMPANION_LABEL)
  const choices = menu.submenu as MenuItemConstructorOptions[]
  expect(choices.map(item => item.type)).toEqual(['radio', 'radio', 'radio'])
  expect(choices.map(item => item.label)).toEqual(COMPANION_MODES.map(option => option.label))
  expect(choices.filter(item => item.checked).map(item => item.id)).toEqual(['show-fai-auto'])
  for (const [index, option] of COMPANION_MODES.entries()) {
    Reflect.apply(choices[index]!.click!, undefined, [])
    expect(mode).toBe(option.value)
    const rebuilt = companionMenu(controls).submenu as MenuItemConstructorOptions[]
    expect(rebuilt.filter(item => item.checked).map(item => item.id)).toEqual(['show-fai-' + mode])
  }
})

it('refreshes the existing View menu after a change outside the title bar', () => {
  const item = { checked: false } as MenuItem
  const getMenuItemById = vi.fn<Menu['getMenuItemById']>(() => item)
  syncCompanionMenu({ getMenuItemById }, 'off')
  expect(getMenuItemById).toHaveBeenCalledWith('show-fai-off')
  expect(item.checked).toBe(true)
})
