import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { activePermissionPreset, resolveToolAccess } from '@shared/permission-presets'
import { openStore } from './index'

it('keeps old workspace choices, persists modes and pins on reopening, and rejects invalid inputs', () => {
  const folder = mkdtempSync(join(tmpdir(), 'faibots-workspace-preferences-'))
  const database = join(folder, 'store.db')
  let store = openStore(database, { homeDir: folder })
  try {
    const bot = store.bots.create({ name: 'Layout editor', toolPermissions: { shell: 'never', write_file: 'always' } })
    store.settings.update({ userName: 'Designer', toolPermissions: { edit_file: 'ask' } })
    const legacy = store.settings.get()
    expect(legacy.hiddenWorkspaceModules).toBeUndefined()
    expect(activePermissionPreset(legacy, bot.id)).toBe('configured')
    expect(resolveToolAccess(legacy, bot, 'write_file', 'ask').mode).toBe('always')
    store.settings.update({ permissionPreset: 'review', botPermissionPresets: { [bot.id]: 'explore' }, hiddenWorkspaceModules: ['analytics'] })
    store.close()
    store = openStore(database, { homeDir: folder })
    const saved = store.settings.get()
    expect(saved).toMatchObject({ userName: 'Designer', hiddenWorkspaceModules: ['analytics'], permissionPreset: 'review',
      botPermissionPresets: { [bot.id]: 'explore' }, toolPermissions: { edit_file: 'ask' } })
    expect(store.bots.get(bot.id)?.toolPermissions).toEqual({ shell: 'never', write_file: 'always' })
    expect(resolveToolAccess(saved, bot, 'write_file', 'ask').mode).toBe('never')
    expect(resolveToolAccess(saved, bot, 'list_dir', 'ask').mode).toBe('ask')
    for (const invalid of [{ permissionPreset: 'unrestricted' }, { botPermissionPresets: { [bot.id]: 'bogus' } }, { hiddenWorkspaceModules: [' '] }])
      expect(() => store.settings.update(invalid as never)).toThrow()
    expect(store.settings.get()).toEqual(saved)
    const restored = store.settings.update({ hiddenWorkspaceModules: [], permissionPreset: 'configured', botPermissionPresets: {} })
    expect(resolveToolAccess(restored, bot, 'shell', 'ask').mode).toBe('never')
    expect(resolveToolAccess(restored, bot, 'write_file', 'ask').mode).toBe('always')
  } finally {
    store.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
