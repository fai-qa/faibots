import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotRecipe } from '@shared/domain'
import { createMcpHost } from '../mcp/host'
import { createMemoryService, type PlatformMemoryService } from '../memory/memory'
import { createSkillService, type PlatformSkillService } from '../skills/skills'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { createRecipeService } from './recipes'

describe('RecipeService', () => {
  let dir: string
  let store: PlatformStore
  let memory: PlatformMemoryService
  let skills: PlatformSkillService
  let mcp: ReturnType<typeof createMcpHost>
  let recipes: ReturnType<typeof createRecipeService>

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'faibots-recipes-'))
    store = openStore(':memory:', { homeDir: dir })
    const bus = fakeBus()
    memory = createMemoryService(store.db)
    skills = createSkillService({ dataDir: join(dir, 'data'), homeDir: dir, store, bus })
    mcp = createMcpHost({ db: store.db, bus, homeDir: dir, store, connector: async () => { throw new Error('no network in tests') } })
    recipes = createRecipeService({ store, memory, skills, mcp })
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await mcp.shutdown()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('round-trips a bot: profile, soul, memory with dates, skills and connectors', () => {
    const github = mcp.save({ name: 'github', transport: 'stdio', command: 'gh-mcp', enabled: true, disabledTools: [], customInstructions: '' })
    mcp.save({ name: 'other', transport: 'stdio', command: 'x', enabled: true, disabledTools: [], customInstructions: '' })
    const bot = store.bots.create({
      name: 'Researcher', label: 'Research', description: 'Finds sources', soul: '# Soul\nCurious and careful.',
      avatar: { shape: 'gem', color: 'violet' }, mcpServerIds: [github.id]
    })
    memory.setProfile(bot.id, 'Works for Alex.')
    memory.add({ botId: bot.id, text: 'Prefers primary sources', createdBy: 'bot', createdAt: Date.parse('2026-01-02T00:00:00Z') })
    const lib = skills.save({ name: 'cite', description: 'Use when citing', body: 'Use APA.' })
    store.bots.update(bot.id, { skillIds: [lib.id] })
    skills.save({ name: 'dig', description: 'Use when digging', body: 'Go deep.', ownerBotId: bot.id })

    const recipe = recipes.exportRecipe(bot.id, { includeProfileMemory: true, includeLogMemory: true })
    expect(recipe).toEqual({
      format: 'faibots.bot-recipe',
      version: 1,
      profile: { name: 'Researcher', label: 'Research', description: 'Finds sources', avatarColor: 'violet', avatarShape: 'gem' },
      soul: '# Soul\nCurious and careful.',
      memory: [
        { tier: 'profile', content: 'Works for Alex.' },
        { tier: 'log', content: 'Prefers primary sources', createdAt: '2026-01-02T00:00:00.000Z' }
      ],
      skills: [
        { name: 'dig', description: 'Use when digging', content: 'Go deep.\n' },
        { name: 'cite', description: 'Use when citing', content: 'Use APA.\n' }
      ],
      mcpServers: [{ name: 'github' }], connectorScope: 'selected', toolPermissions: {}
    })

    const copy = recipes.importRecipe(JSON.parse(JSON.stringify(recipe)) as BotRecipe, { includeProfileMemory: true, includeLogMemory: true })
    expect(copy.id).not.toBe(bot.id)
    expect(copy).toMatchObject({ name: 'Researcher', handle: 'researcher2', soul: '# Soul\nCurious and careful.', isPrimary: false })
    expect(copy.avatar).toEqual({ shape: 'gem', color: 'violet' })
    expect(copy.mcpServerIds).toEqual([github.id])
    expect(memory.getProfile(copy.id).content).toBe('Works for Alex.')
    expect(memory.list(copy.id).map((f) => [f.text, new Date(f.createdAt).toISOString()])).toEqual([
      ['Prefers primary sources', '2026-01-02T00:00:00.000Z']
    ])
    // Recipe skills become the new bot's own private skills.
    expect(skills.list(copy.id).map((s) => [s.name, s.source, s.ownerBotId])).toEqual([
      ['cite', 'bot', copy.id], ['dig', 'bot', copy.id]
    ])
  })

  it('accepts minimal recipes and rejects other JSON', () => {
    const bot = recipes.importRecipe({
      format: 'faibots.bot-recipe', version: 1,
      profile: { name: 'Mini', avatarColor: 'not-a-colour' }
    } as unknown as BotRecipe)
    expect(bot.name).toBe('Mini')
    expect(bot.mcpServerIds).toEqual([])
    expect(() => recipes.importRecipe({ format: 'something-else' } as unknown as BotRecipe)).toThrow(/not a faibots bot recipe/)
  })

  it('leaves out connectors the user does not have', () => {
    const bot = recipes.importRecipe({
      format: 'faibots.bot-recipe', version: 1,
      profile: { name: 'X', label: '', description: '', avatarColor: 'red', avatarShape: 'star' },
      soul: '', memory: [], skills: [], mcpServers: [{ name: 'missing' }]
    })
    expect(bot.mcpServerIds).toEqual([])
  })

  it('omits both kinds of memory by default and lets each be selected independently', () => {
    const bot = store.bots.create({ name: 'Private notes', mcpServerIds: [] })
    memory.setProfile(bot.id, 'Fictional profile note')
    memory.add({ botId: bot.id, text: 'Fictional remembered fact', createdBy: 'user' })
    expect(recipes.exportRecipe(bot.id).memory).toEqual([])
    expect(recipes.exportRecipe(bot.id).connectorScope).toBe('selected')
    const full = recipes.exportRecipe(bot.id, { includeProfileMemory: true, includeLogMemory: true })
    expect(recipes.previewRecipe(full).memory).toEqual({ profile: 1, log: 1 })
    const none = recipes.importRecipe(full)
    expect(memory.getProfile(none.id).content).toBe('')
    expect(memory.list(none.id)).toEqual([])
    const profileOnly = recipes.importRecipe(full, { includeProfileMemory: true })
    expect(memory.getProfile(profileOnly.id).content).toBe('Fictional profile note')
    expect(memory.list(profileOnly.id)).toEqual([])
    const logsOnly = recipes.importRecipe(full, { includeLogMemory: true })
    expect(memory.getProfile(logsOnly.id).content).toBe('')
    expect(memory.list(logsOnly.id)[0]?.text).toBe('Fictional remembered fact')
  })

  it('previews connector differences, omits unavailable connectors and never grants imported permission', () => {
    const save = (name: string, enabled = true) => mcp.save({ name, transport: 'stdio', command: 'fixture-command', enabled, disabledTools: [], customInstructions: '' })
    const ready = save('Ready'); save('Off', false); save('Duplicate'); save('Other')
    // Old data from outside the save API can contain conflicting names.
    const rows = mcp.list().map(row => row.server.name === 'Other' ? { ...row, server: { ...row.server, name: 'duplicate' } } : row)
    vi.spyOn(mcp, 'list').mockReturnValue(rows)
    const recipe = { format: 'faibots.bot-recipe', version: 1, profile: { name: 'Preview' },
      mcpServers: ['Ready', 'Off', 'Missing', 'Duplicate'].map(name => ({ name })),
      toolPermissions: { execute: 'always', read_file: 'ask', write_file: 'never' } }
    const preview = recipes.previewRecipe(recipe)
    expect(preview.connectors.map(c => c.status)).toEqual(['available', 'disabled', 'missing', 'ambiguous'])
    expect(preview.permissions).toContainEqual({ toolName: 'execute', requested: 'always', effective: 'ask' })
    const imported = recipes.importRecipe(recipe)
    expect(imported.mcpServerIds).toEqual([ready.id])
    expect(imported.toolPermissions).toEqual({ execute: 'ask', read_file: 'ask', write_file: 'never' })
    const restricted = recipes.importRecipe(recipe, { connectorNames: [], permissionOverrides: { execute: 'never' } })
    expect(restricted.mcpServerIds).toEqual([])
    expect(restricted.toolPermissions.execute).toBe('never')
    expect(() => recipes.importRecipe(recipe, { connectorNames: ['Missing'] })).toThrow(/available/)
    expect(() => recipes.importRecipe(recipe, { permissionOverrides: { invented: 'ask' } })).toThrow(/Only recipe/)
    expect(() => recipes.importRecipe(recipe, { permissionOverrides: { execute: 'always' } } as never)).toThrow()
  })

  it('reads legacy v1 recipes, strips non-portable fields and snapshots all-connector selections', () => {
    const server = mcp.save({ name: 'Local', transport: 'stdio', command: 'local-command', env: { FIXTURE_KEY: 'not-a-real-secret' }, enabled: true, disabledTools: [], customInstructions: '' })
    const legacy = { format: 'faibots.bot-recipe', version: 1, profile: { name: 'Legacy' }, mcpServers: [],
      provider: { apiKey: 'fixture-key' }, credentials: { password: 'fixture-password' }, model: { providerId: 'other' } }
    const preview = recipes.previewRecipe(legacy)
    expect(JSON.stringify(preview.recipe)).not.toMatch(/fixture-key|fixture-password|apiKey|credentials/)
    expect(preview.connectors).toEqual([{ name: 'Local', status: 'available' }])
    const bot = recipes.importRecipe(legacy)
    expect(bot.mcpServerIds).toEqual([server.id])
    expect(bot.model.providerId).not.toBe('other')
    expect(JSON.stringify(recipes.exportRecipe(bot.id))).not.toMatch(/local-command|FIXTURE_KEY|not-a-real-secret/)
    mcp.save({ name: 'Later', transport: 'stdio', command: 'later', enabled: true, disabledTools: [], customInstructions: '' })
    expect(store.bots.get(bot.id)?.mcpServerIds).toEqual([server.id])
  })

  it('preserves local never permissions even when the source or import options request more access', () => {
    store.settings.update({ toolPermissions: { execute: 'never' } })
    const recipe = { format: 'faibots.bot-recipe', version: 1, profile: { name: 'No access' }, toolPermissions: { execute: 'always' } }
    expect(recipes.previewRecipe(recipe).permissions).toEqual([{ toolName: 'execute', requested: 'always', effective: 'never', locked: true }])
    expect(recipes.importRecipe(recipe).toolPermissions.execute).toBe('never')
    expect(() => recipes.importRecipe(recipe, { permissionOverrides: { execute: 'ask' } })).toThrow(/Local denied/)
    // Re-check at import time, even when defaults change after the preview.
    store.settings.update({ toolPermissions: { execute: 'ask' } })
    const preview = recipes.previewRecipe(recipe)
    store.settings.update({ toolPermissions: { execute: 'never' } })
    expect(recipes.importRecipe(preview.recipe).toolPermissions.execute).toBe('never')
  })

  it('rejects invalid and oversized content before creating anything', () => {
    const recipe = { format: 'faibots.bot-recipe', version: 1, profile: { name: 'Invalid' } }
    const count = store.bots.list().length
    for (const bad of [
      { ...recipe, version: 2 }, { ...recipe, soul: 'x'.repeat(100_001) },
      { ...recipe, memory: [{ tier: 'log', content: 'x'.repeat(4001) }] },
      { ...recipe, skills: [{ name: 'empty', content: '  ' }] },
      { ...recipe, ignored: 'x'.repeat(5 * 1024 * 1024) },
      { ...recipe, memory: [{ tier: 'profile', content: 'x'.repeat(15000) }, { tier: 'profile', content: 'x'.repeat(15000) }] }
    ]) expect(() => recipes.importRecipe(bad)).toThrow()
    expect(store.bots.list()).toHaveLength(count)
  })

  it('removes the new bot and its skills if a local write fails', () => {
    const count = store.bots.list().length
    const save = skills.save.bind(skills)
    const stub = vi.spyOn(skills, 'save').mockImplementationOnce(save).mockImplementationOnce(() => { throw new Error('Fixture disk failure') })
    expect(() => recipes.importRecipe({ format: 'faibots.bot-recipe', version: 1, profile: { name: 'Rollback' },
      skills: [{ name: 'one', content: 'One' }, { name: 'two', content: 'Two' }] })).toThrow(/disk failure/)
    expect(store.bots.list()).toHaveLength(count)
    expect(skills.list().some(s => s.name === 'one')).toBe(false)
    stub.mockRestore()
  })
})
