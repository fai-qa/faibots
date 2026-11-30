import { EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import bundledCatalog from '@shared/marketplace-catalog.json'
import type { Bot } from '@shared/domain'
import type { RecipeService } from '../contracts'
import { createMarketplaceCatalog, parseMarketplaceUrl, resolveMarketplaceEntry } from './catalog'
import { createMarketplaceHandoff, MAX_MARKETPLACE_PENDING } from './service'
import { installMarketplaceProtocol } from './protocol'
import { createRecipeService } from '../recipes/recipes'
import { createMemoryService } from '../memory/memory'
import { createSkillService } from '../skills/skills'
import { openStore } from '../store'
import { fakeBus } from '../store/test-helpers'

const catalog = createMarketplaceCatalog()
const first = [...catalog.values()][0]!
const link = (entry = first) => `faibots://marketplace/import?id=${entry.id}&version=${entry.version}&sha256=${entry.sha256}`
const bot = { id: 'synthetic-bot', name: 'Synthetic bot' } as Bot
function fixture() {
  const recipes = {
    previewRecipe: vi.fn(recipe => ({ recipe, memory: { profile: 0, log: 0 }, connectors: [], permissions: [], warnings: [] })),
    importRecipe: vi.fn(() => bot), exportRecipe: vi.fn()
  } satisfies RecipeService
  const notify = vi.fn(), focus = vi.fn(), imported = vi.fn()
  const handoff = createMarketplaceHandoff({ recipes: () => recipes, notify, focus, imported })
  return { handoff, recipes, notify, focus, imported }
}

describe('marketplace URL and bundled catalog boundary', () => {
  it('resolves exact known identities with either query order', () => {
    const identity = parseMarketplaceUrl(link())
    expect(resolveMarketplaceEntry(catalog, identity)).toEqual(first)
    expect(parseMarketplaceUrl(`faibots://marketplace/import?sha256=${first.sha256}&id=${first.id}&version=${first.version}`)).toEqual(identity)
  })
  it.each([
    ['external scheme', link().replace('faibots:', 'https:')],
    ['scheme case', link().replace('faibots:', 'FAIBOTS:')],
    ['wrong host', link().replace('marketplace/', 'elsewhere/')],
    ['credentials', link().replace('marketplace/', 'user@marketplace/')],
    ['port', link().replace('marketplace/', 'marketplace:80/')],
    ['fragment', `${link()}#secret`],
    ['empty fragment', `${link()}#`],
    ['unknown key', `${link()}&url=https://example.invalid/recipe`],
    ['duplicate key', `${link()}&id=${first.id}`],
    ['missing key', link().replace(`&version=${first.version}`, '')],
    ['blank value', link().replace(`id=${first.id}`, 'id=')],
    ['uppercase digest', link().replace(first.sha256, first.sha256.toUpperCase())],
    ['encoded value', link().replace(first.id, '%72esearch-brief')],
    ['encoded separator', link().replace('/import', '/%69mport')],
    ['traversal', link().replace('/import', '/a/../import')],
    ['backslash', link().replace('/import', '\\import')],
    ['slash in slug', link().replace(first.id, 'a/b')],
    ['dots in slug', link().replace(first.id, '..')],
    ['space', `${link()} `],
    ['control', `${link()}\n`],
    ['oversize', `faibots://marketplace/import?${'x'.repeat(1000)}`]
  ])('rejects %s before lookup', (_label, url) => {
    expect(() => parseMarketplaceUrl(url)).toThrow(/invalid/)
  })
  it('rejects unknown IDs, version conflicts and digest conflicts', () => {
    const identity = parseMarketplaceUrl(link())
    expect(() => resolveMarketplaceEntry(catalog, { ...identity, id: 'not-bundled' })).toThrow(/not in this version/)
    expect(() => resolveMarketplaceEntry(catalog, { ...identity, version: '2.0.0' })).toThrow(/does not match/)
    expect(() => resolveMarketplaceEntry(catalog, { ...identity, sha256: '0'.repeat(64) })).toThrow(/does not match/)
  })
  it('validates the shipped catalog and rejects changed recipe bytes and duplicate IDs', () => {
    expect(catalog.size).toBeGreaterThan(0)
    for (const entry of catalog.values()) {
      expect(createHash('sha256').update(JSON.stringify(entry.recipe)).digest('hex')).toBe(entry.sha256)
      expect(entry.recipe.memory).toEqual([])
      expect(entry.recipe.mcpServers).toEqual([])
      expect(entry.recipe.toolPermissions).toEqual({})
      expect(entry.recipe.connectorScope).toBe('selected')
      expect(parseMarketplaceUrl(link(entry))).toMatchObject({ id: entry.id })
    }
    const changed = structuredClone(bundledCatalog)
    changed.entries[0]!.recipe.soul += ' Changed.'
    expect(() => createMarketplaceCatalog(changed)).toThrow(/catalog is invalid/)
    expect(() => createMarketplaceCatalog({ ...bundledCatalog, entries: [bundledCatalog.entries[0], bundledCatalog.entries[0]] })).toThrow(/catalog is invalid/)
    expect(() => createMarketplaceCatalog({ ...bundledCatalog, version: 2 })).toThrow(/catalog is invalid/)
  })
})

describe('marketplace review ownership', () => {
  it('queues before ready, deduplicates all three entrypoints, and focuses without importing', () => {
    const f = fixture()
    const emitter = new EventEmitter()
    const app = Object.assign(emitter, { isPackaged: false, setAsDefaultProtocolClient: vi.fn() })
    installMarketplaceProtocol(app as unknown as App, f.handoff, { argv: ['faibots.exe', link()], smoke: true, customProfile: true, focus: f.focus })
    const event = { preventDefault: vi.fn() }
    emitter.emit('open-url', event, link())
    emitter.emit('second-instance', {}, ['faibots.exe', '--user-data-dir=synthetic', link()])
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(f.notify).not.toHaveBeenCalled()
    expect(f.recipes.importRecipe).not.toHaveBeenCalled()
    const pending = f.handoff.pending()!
    expect(pending.kind).toBe('recipe')
    f.handoff.dismiss(pending.token)
    expect(f.handoff.pending()).toBeNull()
    expect(f.focus).toHaveBeenCalled()
    expect(app.setAsDefaultProtocolClient).not.toHaveBeenCalled()
  })
  it('keeps pending reviews across renderer reload and resumes event delivery only after handshake', () => {
    const f = fixture()
    f.handoff.pending()
    f.handoff.acceptUrl(link())
    expect(f.notify).toHaveBeenCalledOnce()
    const original = f.handoff.pending()
    f.handoff.rendererUnavailable()
    f.handoff.acceptUrl('faibots://marketplace/bad')
    expect(f.notify).toHaveBeenCalledOnce()
    expect(f.handoff.pending()).toEqual(original)
    f.handoff.dismiss(original!.token)
    expect(f.handoff.pending()?.kind).toBe('error')
  })
  it('imports only after preview and returns the same bot for double clicks or lost replies', () => {
    const f = fixture()
    f.handoff.acceptUrl(link())
    expect(() => f.handoff.importRecipe('a'.repeat(36))).toThrow(/Review/)
    const pending = f.handoff.pending()!
    const options = { includeProfileMemory: false, connectorNames: [], permissionOverrides: {} }
    expect(f.handoff.importRecipe(pending.token, options)).toEqual(bot)
    expect(f.handoff.importRecipe(pending.token, options)).toEqual(bot)
    expect(f.handoff.pending()).toMatchObject({ kind: 'complete', botId: bot.id })
    f.handoff.dismiss(pending.token)
    expect(f.handoff.importRecipe(pending.token, options)).toEqual(bot)
    expect(f.recipes.importRecipe).toHaveBeenCalledExactlyOnceWith(first.recipe, options)
    expect(f.imported).toHaveBeenCalledOnce()
  })
  it('allows cancellation then retry; stale tokens cannot import or dismiss the new review', () => {
    const f = fixture()
    f.handoff.acceptUrl(link())
    const old = f.handoff.pending()!
    f.handoff.dismiss(old.token)
    f.handoff.acceptUrl(link())
    const current = f.handoff.pending()!
    expect(current.token).not.toBe(old.token)
    f.handoff.dismiss(old.token)
    expect(f.handoff.pending()?.token).toBe(current.token)
    expect(() => f.handoff.importRecipe(old.token)).toThrow(/cancelled/)
    expect(f.recipes.importRecipe).not.toHaveBeenCalled()
  })
  it('keeps a failed import review retryable without consuming the token', () => {
    const f = fixture()
    f.recipes.importRecipe.mockImplementationOnce(() => { throw new Error('Synthetic failure') })
    f.handoff.acceptUrl(link())
    const pending = f.handoff.pending()!
    expect(() => f.handoff.importRecipe(pending.token)).toThrow('Synthetic failure')
    expect(f.handoff.pending()?.kind).toBe('recipe')
    expect(f.handoff.importRecipe(pending.token)).toEqual(bot)
    expect(f.imported).toHaveBeenCalledOnce()
  })
  it('shows invalid/unknown/stale links as dismissible errors without creating a bot', () => {
    const f = fixture()
    for (const url of ['faibots://bad', link().replace(first.id, 'unknown'), link().replace(first.version, '2.0.0'), link().replace(first.sha256, '0'.repeat(64))]) {
      f.handoff.acceptUrl(url)
      const pending = f.handoff.pending()!
      expect(pending.kind).toBe('error')
      expect(() => f.handoff.importRecipe(pending.token)).toThrow(/Review/)
      f.handoff.dismiss(pending.token)
    }
    expect(f.recipes.importRecipe).not.toHaveBeenCalled()
  })
  it('bounds the queue and reports overflow without replacing an open review', () => {
    const f = fixture()
    const entries = Array.from({ length: 20 }, (_, i) => ({ ...first, id: `synthetic-${i}` }))
    const handoff = createMarketplaceHandoff({ recipes: () => f.recipes, notify: f.notify, focus: f.focus, imported: f.imported, catalog: new Map(entries.map(entry => [entry.id, entry])) })
    for (const entry of entries) handoff.acceptUrl(link(entry))
    const seen = []
    for (let pending = handoff.pending(); pending; pending = handoff.pending()) {
      seen.push(pending); handoff.dismiss(pending.token)
    }
    expect(seen).toHaveLength(MAX_MARKETPLACE_PENDING)
    expect(seen[0]).toMatchObject({ kind: 'recipe', entry: { id: 'synthetic-0' } })
    expect(seen.at(-1)).toMatchObject({ kind: 'error', message: expect.stringContaining('Too many') })
  })
  it.each([
    [false, false, false, false], [true, true, false, false], [true, false, true, false], [true, false, false, true]
  ])('registers only a packaged non-test default profile (%s/%s/%s)', (packaged, smoke, customProfile, registered) => {
    const f = fixture()
    const app = Object.assign(new EventEmitter(), { isPackaged: packaged, setAsDefaultProtocolClient: vi.fn() })
    installMarketplaceProtocol(app as unknown as App, f.handoff, { argv: [], smoke, customProfile, focus: f.focus })
    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledTimes(registered ? 1 : 0)
  })
})

it('imports every bundled recipe through the existing conservative service in disposable storage', () => {
  const dir = mkdtempSync(join(tmpdir(), 'faibots-marketplace-'))
  const store = openStore(':memory:', { homeDir: dir })
  try {
    const memory = createMemoryService(store.db)
    const skills = createSkillService({ dataDir: join(dir, 'data'), homeDir: dir, store, bus: fakeBus() })
    const recipes = createRecipeService({ store, memory, skills, mcp: { list: () => [] } })
    const f = createMarketplaceHandoff({ recipes: () => recipes, notify: () => {}, focus: () => {}, imported: () => {} })
    for (const entry of catalog.values()) {
      f.acceptUrl(link(entry))
      const preview = f.pending()!
      expect(preview.kind).toBe('recipe')
      const created = f.importRecipe(preview.token)
      expect(created).toMatchObject({ name: entry.name, isPrimary: false, mcpServerIds: [], toolPermissions: {} })
      expect(memory.getProfile(created.id).content).toBe('')
      expect(memory.list(created.id)).toEqual([])
      expect(skills.list(created.id).length).toBeGreaterThan(0)
      f.dismiss(preview.token)
    }
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
