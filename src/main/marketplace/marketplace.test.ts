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
import { createMarketplaceCatalog, MAX_MARKETPLACE_ENTRIES, parseMarketplaceUrl, resolveMarketplaceEntry } from './catalog'
import { createMarketplaceHandoff, MAX_MARKETPLACE_PENDING } from './service'
import { installMarketplaceProtocol } from './protocol'
import { createRecipeService } from '../recipes/recipes'
import { createMemoryService } from '../memory/memory'
import { createSkillService } from '../skills/skills'
import { buildSystemPrompt } from '../agent/prompt'
import { openStore } from '../store'
import { fakeBus } from '../store/test-helpers'

const catalog = createMarketplaceCatalog()
const first = [...catalog.values()][0]!
// Published entries must remain unchanged so older installed apps can still open their links.
const publishedEntryDigests: Record<string, string> = {
  'research-brief': '7394e2c2730b773410857697f857e41b0f074cbb1309dd4b49e6f5ebcddeed4f',
  'release-reviewer': 'c6a5250c34ac660627ac8d962a16230cbf88484ec7418281c150d88bb2425b81',
  'writing-editor': 'f744705215396511ab4c020e0e8f0bf076e8ce2bea913ecbef76c11550ab27c4',
  'project-planner': 'f32c1bd1d49660bd84f4be93f9605bff68f67bca06698e74dfced3e1e0159fff',
  'meeting-notes': '3a40384be7d0d2ee0bd37c4b2e276fe5712f65f65ddb7415a0574668f8289ca5',
  'data-explainer': '022895be5efd871b5662862973e07c0b1c0a1fda9a78bc2443330a5239ce4625',
  'design-critic': '4debce293b7755d6a52f0fe02c2a67d4a99a4cc7c98baabca9de43f4e1da145c',
  'weekly-planner': 'b3bc8fe4069d3470a5c87216c2f55f9c4af4b7f464df87992bd08b15c6274a48'
}
const link = (entry = first) => `faibots://marketplace/import?id=${entry.id}&version=${entry.version}&sha256=${entry.sha256}`
const bot = { id: 'synthetic-bot', name: 'Synthetic bot' } as Bot
function fixture(entries?: ReturnType<typeof createMarketplaceCatalog>) {
  const recipes = {
    previewRecipe: vi.fn(recipe => ({ recipe, memory: { profile: 0, log: 0 }, connectors: [], permissions: [], warnings: [] })),
    importRecipe: vi.fn(() => bot), exportRecipe: vi.fn()
  } satisfies RecipeService
  const notify = vi.fn(), focus = vi.fn(), imported = vi.fn()
  const handoff = createMarketplaceHandoff({ recipes: () => recipes, notify, focus, imported, catalog: entries })
  return { handoff, recipes, notify, focus, imported }
}

describe('desktop marketplace browsing', () => {
  it('lists a safe summary and opens the exact bundled recipe for review', () => {
    const { handoff, recipes } = fixture()
    const list = handoff.listRecipes()
    expect(list).toHaveLength(catalog.size)
    expect(list[0]).toEqual({
      id: first.id, name: first.name, description: bundledCatalog.descriptions['research-brief'], label: first.recipe.profile.label,
      category: 'Research', featured: true, version: first.version, skillNames: ['build-research-brief'],
      ...bundledCatalog.details['research-brief'], example: bundledCatalog.examples['research-brief']
    })
    expect(() => handoff.reviewRecipe('unavailable')).toThrow('unavailable')
    handoff.reviewRecipe(first.id)
    expect(handoff.pending()).toMatchObject({ kind: 'recipe', entry: { id: first.id, sha256: first.sha256 } })
    expect(recipes.importRecipe).not.toHaveBeenCalled()
  })
  it('describes every existing role without changing its downloadable file and offers three reusable starting bots', () => {
    const list = fixture().handoff.listRecipes()
    const starters = ['Business User', 'Vibe Coder', 'Product Strategist']
    const ids = list.map(entry => entry.id).sort()
    expect(ids).toEqual(Object.keys(bundledCatalog.descriptions).sort())
    expect(ids).toEqual(Object.keys(bundledCatalog.details).sort())
    expect(ids).toEqual(Object.keys(bundledCatalog.examples).sort())
    for (const row of list) {
      expect(row.taskAr).toMatch(/\p{Script=Arabic}/u)
      expect(row.requirements.length).toBeGreaterThan(20)
      expect(row.example?.prompt).toBeTruthy()
      expect(row.example?.result).toBeTruthy()
      expect(row.skillNames).toEqual(catalog.get(row.id)!.recipe.skills.map(skill => skill.name))
    }
    for (const name of starters) {
      const row = list.find(entry => entry.name === name)!
      const bot = bundledCatalog.entries.find(entry => entry.id === row.id)!
      expect(row.description.length).toBeGreaterThan(30)
      expect(bot.starterPrompt).toBeTruthy()
      expect(bot.recipe.skills).toHaveLength(1)
      expect(bot.recipe.mcpServers).toEqual([])
      expect(bot.recipe.toolPermissions).toEqual({})
      expect(bundledCatalog.examples[bot.id as keyof typeof bundledCatalog.examples].result.length).toBeGreaterThan(60)
    }
  })

  it('lists an added role from its own metadata without returning its private recipe contents', () => {
    const recipe = { ...first.recipe, profile: { ...first.recipe.profile, name: 'Shipment checker', label: 'Logistics' },
      soul: 'Private instructions', skills: [{ name: 'check-status', description: 'Private details', content: 'Private content' }],
      memory: [{ tier: 'profile', content: 'Private notes' }], mcpServers: [{ name: 'Private connector' }] }
    const extra = { id: 'shipment-checker', name: 'Shipment checker', version: '2.0.0', creator: 'fai',
      recipe, sha256: createHash('sha256').update(JSON.stringify(recipe)).digest('hex'), category: 'Operations',
      summary: 'Match shipment IDs against a report.', taskAr: 'متابعة حالة الشحنات', requirements: 'Order numbers and a dated report.',
      starterPrompt: 'Which shipments have a recorded delivery?', deliverable: 'A list of unmatched orders.', featured: true }
    const { handoff } = fixture(createMarketplaceCatalog({ ...bundledCatalog, entries: [...bundledCatalog.entries, extra] }))
    const row = handoff.listRecipes().at(-1)!
    expect(row).toEqual({ id: extra.id, name: extra.name, label: 'Logistics', category: 'Operations', description: extra.summary,
      taskAr: extra.taskAr, requirements: extra.requirements, version: extra.version, featured: true, skillNames: ['check-status'],
      example: { prompt: extra.starterPrompt, deliverable: extra.deliverable } })
    row.skillNames.length = 0
    row.example!.prompt = 'Altered'
    expect(handoff.listRecipes().at(-1)).toMatchObject({ skillNames: ['check-status'], example: { prompt: extra.starterPrompt } })
    handoff.reviewRecipe(extra.id)
    expect(handoff.pending()).toMatchObject({ kind: 'recipe', entry: { id: extra.id, sha256: extra.sha256 } })
  })

  it('handles absent or malformed optional fields without borrowing a bundled example by name or ID', () => {
    const recipe = { ...first.recipe, profile: { ...first.recipe.profile, label: '', description: 'Private edition for local testing.' },
      skills: [], soul: 'Changed instructions' }
    const alternate = { id: first.id, name: first.name, version: first.version, creator: 'fai',
      sha256: createHash('sha256').update(JSON.stringify(recipe)).digest('hex'), recipe }
    for (const entry of [alternate, { ...alternate, category: {}, featured: 'yes', taskAr: [], requirements: 12, starterPrompt: 'Missing output' }]) {
      const { handoff } = fixture(createMarketplaceCatalog({ ...bundledCatalog, entries: [entry] }))
      expect(handoff.listRecipes()).toEqual([{ id: entry.id, name: entry.name, version: entry.version,
        label: '', category: 'Other', description: recipe.profile.description, featured: false, taskAr: '', requirements: '', skillNames: [] }])
    }
    expect(() => createMarketplaceCatalog({ ...bundledCatalog, entries: [{ ...alternate, sha256: first.sha256 }] })).toThrow(/catalog is invalid/)
  })

  it('uses the profile label and description for a minimal recipe with no optional browse data', () => {
    const recipe = { format: 'faibots.bot-recipe', version: 1,
      profile: { name: 'Cost note', label: 'Reporting', description: 'Explain the cost lines in a supplied table.' } }
    const entry = { id: 'cost-note', name: recipe.profile.name, version: '1.0.0', creator: 'fai',
      sha256: createHash('sha256').update(JSON.stringify(recipe)).digest('hex'), recipe }
    const { handoff } = fixture(createMarketplaceCatalog({ format: 'faibots.marketplace', version: 1, entries: [entry] }))
    expect(handoff.listRecipes()).toEqual([{ id: entry.id, name: entry.name, version: entry.version,
      label: 'Reporting', category: 'Reporting', description: recipe.profile.description, featured: false,
      taskAr: '', requirements: '', skillNames: [] }])
  })

  it('keeps optional tools and missing evidence visible in high-impact examples', () => {
    const list = fixture().handoff.listRecipes()
    const item = (id: string) => list.find(row => row.id === id)!
    expect(item('business-user').example!.result).not.toMatch(/delayed/i)
    expect(item('weekly-planner').example!.result).toMatch(/Tuesday/)
    expect(item('creator-site-desk').requirements).toMatch(/financial dashboard/i)
    expect(item('meeting-to-slides').description).toMatch(/outline/i)
    expect(item('outreach-draft-queue').description).toMatch(/flag/i)
    expect(item('answer-presence').description).toMatch(/sample/i)
    for (const id of ['footage-finisher', 'frame-kit', 'presenter-cut']) {
      expect(item(id).requirements).toMatch(/tools/i)
      expect(item(id).example!.result).toMatch(/plan|specification/i)
    }
  })
})

describe('marketplace URL and bundled catalog boundary', () => {
  it.each(Object.entries(publishedEntryDigests))('preserves the published %s entry', (id, expected) => {
    const entry = catalog.get(id)
    expect(entry).toBeDefined()
    expect(createHash('sha256').update(JSON.stringify(entry)).digest('hex')).toBe(expected)
  })

  it('accepts a full bounded collection and rejects one extra entry', () => {
    const entries = Array.from({ length: MAX_MARKETPLACE_ENTRIES }, (_, index) => ({ ...first, id: `bounded-${index}` }))
    expect(createMarketplaceCatalog({ ...bundledCatalog, entries }).size).toBe(MAX_MARKETPLACE_ENTRIES)
    expect(() => createMarketplaceCatalog({ ...bundledCatalog, entries: [...entries, { ...first, id: 'over-limit' }] })).toThrow(/catalog is invalid/)
  })

  it('accepts the supported one-time schedule file format without relaxing digest checks', () => {
    const recipe = { ...first.recipe, version: 3, routines: [{ name: 'One review', prompt: 'Review the supplied brief', schedule: { kind: 'once', at: Date.UTC(2037, 0, 1) } }] }
    const entry = { ...first, recipe, sha256: createHash('sha256').update(JSON.stringify(recipe)).digest('hex') }
    expect(createMarketplaceCatalog({ ...bundledCatalog, entries: [entry] }).get(first.id)?.recipe).toEqual(recipe)
    expect(() => createMarketplaceCatalog({ ...bundledCatalog, entries: [{ ...entry, sha256: first.sha256 }] })).toThrow(/catalog is invalid/)
  })

  it.each(['version', 'sha256'] as const)('rejects non-string %s identities without coercing them', field => {
    const entry = { ...first, [field]: { toString: () => first[field] } }
    expect(() => createMarketplaceCatalog({ ...bundledCatalog, entries: [entry] })).toThrow(/catalog is invalid/)
  })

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

it.each([...catalog.values()])('imports $id through reviewed handoff and portable JSON with matching instructions', entry => {
  const dir = mkdtempSync(join(tmpdir(), 'faibots-marketplace-'))
  const store = openStore(':memory:', { homeDir: dir })
  try {
    const memory = createMemoryService(store.db)
    const skills = createSkillService({ dataDir: join(dir, 'data'), homeDir: dir, store, bus: fakeBus() })
    const recipes = createRecipeService({ store, memory, skills, mcp: { list: () => [] } })
    const f = createMarketplaceHandoff({ recipes: () => recipes, notify: () => {}, focus: () => {}, imported: () => {} })
    f.acceptUrl(link(entry))
    const preview = f.pending()!
    expect(preview.kind).toBe('recipe')
    const fromHandoff = f.importRecipe(preview.token)
    // Downloaded recipes use the same import service without requiring a bundled identity.
    const downloaded = JSON.parse(JSON.stringify(entry.recipe))
    const filePreview = recipes.previewRecipe(downloaded)
    expect(filePreview.recipe).toEqual(entry.recipe)
    if (entry.id in bundledCatalog.examples) {
      expect(filePreview.example).toEqual(bundledCatalog.examples[entry.id as keyof typeof bundledCatalog.examples])
      expect(filePreview.guidance).toEqual(bundledCatalog.details[entry.id as keyof typeof bundledCatalog.details])
      expect(recipes.previewRecipe({ ...downloaded, soul: 'Different local instructions' }).guidance).toBeUndefined()
      expect(recipes.previewRecipe({ ...downloaded, soul: 'Different local instructions' }).example).toBeUndefined()
    }
    expect(filePreview.duplicates?.matches).toContainEqual(expect.objectContaining({ botId: fromHandoff.id, installedVersion: entry.version }))
    expect(() => recipes.importRecipe(downloaded)).toThrow(/separate copy/)
    const fromFile = recipes.importRecipe(downloaded, { copyReview: filePreview.duplicates!.review })
    expect(fromFile.id).not.toBe(fromHandoff.id)
    for (const created of [fromHandoff, fromFile]) {
      expect(created).toMatchObject({
        name: entry.recipe.profile.name, label: entry.recipe.profile.label,
        description: entry.recipe.profile.description, soul: entry.recipe.soul,
        avatar: { color: entry.recipe.profile.avatarColor, shape: entry.recipe.profile.avatarShape },
        isPrimary: false, mcpServerIds: [], toolPermissions: {}
      })
      expect(memory.getProfile(created.id).content).toBe('')
      expect(memory.list(created.id)).toEqual([])
      expect(store.routines.list(created.id)).toEqual([])
      const actualSkills = skills.list(created.id).map(skill => {
        const full = skills.get(skill.id)
        expect(full.ownerBotId).toBe(created.id)
        return { name: full.name, description: full.description, content: full.body.trimEnd() }
      }).sort((a, b) => a.name.localeCompare(b.name))
      const expectedSkills = entry.recipe.skills.map(skill => ({ ...skill, content: skill.content.trimEnd() }))
        .sort((a, b) => a.name.localeCompare(b.name))
      expect(actualSkills).toEqual(expectedSkills)
      const system = buildSystemPrompt({
        bot: created,
        conversation: {
          id: 'recipe-test', kind: 'dm', title: created.name, botIds: [created.id],
          notes: '', lastEntryAt: 0, unreadCount: 0, createdAt: 0, updatedAt: 0
        },
        others: [], userName: 'Test operator', memoryBlock: '',
        skillsBlock: skills.promptBlock(created.id), mcpInstructions: '',
        workspaceDir: dir, now: new Date(0), platform: 'win32', engine: 'native'
      })
      expect(system.stable).toContain(created.soul)
      for (const skill of expectedSkills) expect(system.stable).toContain(skill.name)
    }
    if (entry.recipe.routines?.length) {
      const optedIn = recipes.importRecipe(downloaded, { includeRoutines: true, copyReview: recipes.previewRecipe(downloaded).duplicates!.review })
      expect(store.routines.list(optedIn.id)).toMatchObject(entry.recipe.routines.map(routine => ({
        ...routine, enabled: false, webhookEnabled: false, hasWebhookToken: false
      })))
      expect(store.routines.runs({ botId: optedIn.id })).toEqual([])
    }
    f.dismiss(preview.token)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
