import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore, type PlatformStore } from './index'
import { checkedWorkspace, pinBotWorkspace, validWorkspaceRoot, workspaceFor } from './workspaces'

describe('bot folder ownership', () => {
  let homeDir: string, root: string, store: PlatformStore
  const open = () => openStore(join(homeDir, 'test.db'), { homeDir, defaultWorkspaceRoot: root })
  const restart = () => { store.close(); store = open() }
  const folder = (id: string) => workspaceFor(store.settings.get(), id)

  beforeEach(() => {
    homeDir = mkdtempSync(join(tmpdir(), 'bot-folders-'))
    root = join(homeDir, 'ملفات الفريق')
    store = open()
  })
  afterEach(() => { store.close(); rmSync(homeDir, { recursive: true, force: true }) })

  it.runIf(process.platform === 'win32')('requires a full drive or server and share without probing any network location', () => {
    for (const path of ['D:\\reports', 'D:/reports', '\\\\files.example\\shared\\تقارير', '\\\\files\\share'])
      expect(validWorkspaceRoot(path), path).toBe(true)
    for (const path of ['D:reports', '\\reports', '/reports', '\\\\files', '\\\\files\\', '\\\\.\\share', '\\\\host\\..'])
      expect(validWorkspaceRoot(path), path).toBe(false)
  })

  it('preserves old folders in place and never hands them to a new bot', () => {
    const bot = store.bots.create({ name: 'Old', handle: 'reports' })
    const other = store.bots.create({ name: 'Old colleague' })
    const original = join(root, 'reports')
    const file = join(original, 'summary.txt')
    mkdirSync(original, { recursive: true })
    writeFileSync(file, 'first team')
    // Existing installation with no ownership field in settings.
    store.db.exec("update settings set data=json_remove(data, '$.workspaceOrigins')")
    restart()
    expect(folder(bot.id)).toBe(original)
    expect(folder(other.id)).toBe(join(root, other.handle))
    store.bots.update(bot.id, { handle: 'renamed' })
    const replacement = store.bots.create({ name: 'New', handle: 'reports' })
    const fresh = folder(replacement.id)
    expect(dirname(fresh)).toBe(root)
    expect(basename(fresh)).toMatch(/^bot\.[a-f0-9]{32}$/)
    expect(folder(bot.id)).toBe(original)
    restart()
    expect(folder(replacement.id)).toBe(fresh)
    expect(pinBotWorkspace(store, bot.id).path).toBe(original)
    const otherRoot = join(homeDir, 'existing folders')
    mkdirSync(join(otherRoot, 'reports'), { recursive: true })
    store.settings.update({ workspaceRoot: otherRoot })
    expect(folder(bot.id)).not.toBe(join(otherRoot, 'reports'))
    expect(dirname(folder(bot.id))).toBe(otherRoot)
    store.settings.update({ workspaceRoot: root })
    expect(folder(bot.id)).toBe(original)
    store.bots.delete(bot.id)
    restart()
    expect(store.settings.get().workspaceOrigins!.handles).toEqual({ [other.id]: other.handle })
    expect(folder(replacement.id)).toBe(fresh)
    expect(readFileSync(file, 'utf8')).toBe('first team')
    expect(store.db.prepare('pragma integrity_check').get()).toMatchObject({ integrity_check: 'ok' })
  })

  it('never backfills a new profile on its second open or inherits old files on delete', () => {
    const bot = store.bots.create({ name: 'Writer' })
    const pin = pinBotWorkspace(store, bot.id)
    mkdirSync(pin.path, { recursive: true })
    expect(pin.current()).toBe(true)
    restart()
    expect(folder(bot.id)).toBe(pin.path)
    expect(store.settings.get().workspaceOrigins?.handles).toEqual({})
    const active = pinBotWorkspace(store, bot.id)
    store.bots.delete(bot.id)
    expect(active.current()).toBe(false)
    expect(folder(store.bots.create({ name: 'Writer' }).id)).not.toBe(pin.path)
  })

  it('fails closed for invalid or ambiguous legacy bindings and never uses an id as a path', () => {
    const settings = store.settings.get()
    const invalid: Record<string, string>[] = [{ a: '../other' }, { a: 'con' }, { a: 'shared', b: 'shared' }]
    for (const handles of invalid) {
      const workspaceOrigins = { ...settings.workspaceOrigins!, handles }
      expect(() => workspaceFor({ ...settings, workspaceOrigins }, 'a')).toThrow(/ambiguous/)
    }
    expect(dirname(folder('../outside'))).toBe(root)
    const malformed = { ...settings.workspaceOrigins!, handles: '{}' as unknown as Record<string, string> }
    expect(() => workspaceFor({ ...settings, workspaceOrigins: malformed }, 'a')).toThrow(/verified/)
    expect(() => workspaceFor({ ...settings, workspaceRoot: 'relative' }, 'a')).toThrow(/absolute/)
  })

  it('rejects a redirected or dangling child even before it has written any files', () => {
    const { id } = store.bots.create({ name: 'Research' })
    const pin = pinBotWorkspace(store, id)
    mkdirSync(root)
    const other = join(homeDir, 'elsewhere')
    mkdirSync(other)
    symlinkSync(other, pin.path, 'junction')
    try {
      expect(pin.current()).toBe(false)
      expect(() => checkedWorkspace(pin.path)).toThrow(/redirected/)
      rmSync(other, { recursive: true })
      expect(() => checkedWorkspace(pin.path)).toThrow(/redirected/)
    } finally { unlinkSync(pin.path) }
    expect(pin.current()).toBe(false)
    expect(pinBotWorkspace(store, id).current()).toBe(true)
  })
})
