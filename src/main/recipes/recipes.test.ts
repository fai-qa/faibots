import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotRecipe } from '@shared/domain'
import bundled from '@shared/marketplace-catalog.json'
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
    expect(() => recipes.importRecipe({ format: 'something-else' } as unknown as BotRecipe)).toThrow(/not a faibots bot file/)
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
    expect(() => recipes.importRecipe(recipe, { permissionOverrides: { invented: 'ask' } })).toThrow(/Only permissions requested/)
    expect(() => recipes.importRecipe(recipe, { permissionOverrides: { execute: 'always' } } as never)).toThrow()
  })

  it('reads legacy v1 recipes, strips non-portable fields and snapshots all-connector selections', () => {
    const server = mcp.save({ name: 'Local', transport: 'stdio', command: 'local-command', env: { FIXTURE_KEY: 'not-a-real-secret' }, enabled: true, disabledTools: [], customInstructions: '' })
    const legacy = { format: 'faibots.bot-recipe', version: 1, profile: { name: 'Legacy' }, mcpServers: [],
      provider: { apiKey: 'fixture-key' }, credentials: { password: 'fixture-password' }, model: { providerId: 'other' } }
    const preview = recipes.previewRecipe(legacy)
    expect(JSON.stringify(preview.recipe)).not.toMatch(/fixture-key|fixture-password|apiKey|credentials/)
    expect(preview.connectors).toEqual([{ name: 'Local', status: 'available', review: expect.any(String) }])
    expect(JSON.stringify(preview)).not.toContain(server.id)
    expect(JSON.stringify(preview)).not.toMatch(/local-command|FIXTURE_KEY|not-a-real-secret/)
    const bot = recipes.importRecipe(legacy)
    expect(bot.mcpServerIds).toEqual([server.id])
    expect(bot.model.providerId).not.toBe('other')
    expect(JSON.stringify(recipes.exportRecipe(bot.id))).not.toMatch(/local-command|FIXTURE_KEY|not-a-real-secret/)
    mcp.save({ name: 'Later', transport: 'stdio', command: 'later', enabled: true, disabledTools: [], customInstructions: '' })
    expect(store.bots.get(bot.id)?.mcpServerIds).toEqual([server.id])
  })

  it('refuses a replacement with the same name before writing a bot and allows a fresh review', () => {
    const config = { name: 'Reports', transport: 'stdio' as const, command: 'local-fixture', enabled: true, disabledTools: [], customInstructions: '' }
    const original = mcp.save(config)
    const preview = recipes.previewRecipe({ format: 'faibots.bot-recipe', version: 1, profile: { name: 'Reports bot' },
      mcpServers: [{ name: 'reports' }], skills: [{ name: 'sample', content: 'Review the report' }] })
    const options = { connectorNames: ['reports'], connectorReviews: [preview.connectors[0]!.review!] }
    const create = vi.spyOn(store.bots, 'create')
    mcp.delete(original.id)
    const replacement = mcp.save(config)
    expect(replacement.id).not.toBe(original.id)
    expect(() => recipes.importRecipe(preview.recipe, { connectorNames: ['reports'] })).toThrow(/refresh connections/i)
    expect(() => recipes.importRecipe(preview.recipe, options)).toThrow(/refresh connections/i)
    expect(create).not.toHaveBeenCalled()
    const current = recipes.previewRecipe(preview.recipe)
    const copy = recipes.importRecipe(current.recipe, { ...options, connectorReviews: [current.connectors[0]!.review!] })
    expect(copy.mcpServerIds).toEqual([replacement.id])
    expect(JSON.stringify(recipes.exportRecipe(copy.id))).not.toContain(current.connectors[0]!.review!)
  })

  it('rejects an in-place configuration edit even at the same timestamp without revealing connection data', () => {
    vi.spyOn(Date, 'now').mockReturnValue(123456789)
    const initial = mcp.save({ name: 'Reports', transport: 'http', url: 'https://example.invalid/reports',
      headers: { Authorization: 'fixture-before' }, enabled: true, disabledTools: [], customInstructions: '' })
    const preview = recipes.previewRecipe({ format: 'faibots.bot-recipe', version: 1, profile: { name: 'Bot' } })
    const options = { connectorNames: ['Reports'], connectorReviews: [preview.connectors[0]!.review!] }
    expect(JSON.stringify(preview)).not.toMatch(/example\.invalid|fixture-before|Authorization/)
    const current = mcp.save({ ...initial, headers: { Authorization: 'fixture-after' } })
    expect(current.updatedAt).toBe(initial.updatedAt)
    const create = vi.spyOn(store.bots, 'create')
    expect(() => recipes.importRecipe(preview.recipe, options)).toThrow(/refresh connections/i)
    expect(() => recipes.importRecipe(preview.recipe, options)).not.toThrow(/fixture-after|fixture-before|example\.invalid/)
    expect(create).not.toHaveBeenCalled()
  })

  it('honors only the reviewed selection and ignores changes to connections left out', () => {
    const save = (name: string) => mcp.save({ name, transport: 'stdio', command: 'fixture', enabled: true, disabledTools: [], customInstructions: '' })
    const selected = save('A')
    const omitted = save('B')
    const preview = recipes.previewRecipe({ format: 'faibots.bot-recipe', version: 1, profile: { name: 'Legacy' } })
    const [a, b] = preview.connectors
    const options = { connectorNames: ['A'], connectorReviews: [a!.review!] }
    const create = vi.spyOn(store.bots, 'create')
    expect(() => recipes.importRecipe(preview.recipe, { connectorNames: ['A'] })).toThrow(/refresh connections/i)
    expect(() => recipes.importRecipe(preview.recipe, { ...options, connectorReviews: [b!.review!] })).toThrow(/refresh connections/i)
    expect(() => recipes.importRecipe(preview.recipe, { connectorReviews: [a!.review!] })).toThrow()
    expect(() => recipes.importRecipe(preview.recipe, { ...options, connectorReviews: ['invalid'] })).toThrow()
    expect(() => recipes.importRecipe({ ...preview.recipe, soul: 'Different instructions' }, options)).toThrow(/refresh connections/i)
    expect(create).not.toHaveBeenCalled()
    mcp.delete(omitted.id)
    save('B')
    save('C')
    const list = vi.spyOn(mcp, 'list')
    expect(recipes.importRecipe(preview.recipe, options).mcpServerIds).toEqual([selected.id])
    expect(list).toHaveBeenCalledOnce()
    mcp.save({ ...selected, enabled: false })
    expect(() => recipes.importRecipe(preview.recipe, options)).toThrow(/refresh connections/i)
    expect(recipes.importRecipe(preview.recipe, { connectorNames: [] }).mcpServerIds).toEqual([])
  })

  it('rejects the entire selection if a second connector disappears or becomes ambiguous', () => {
    for (const name of ['Notes', 'Reports']) {
      mcp.save({ name, transport: 'stdio', command: 'fixture', enabled: true, disabledTools: [], customInstructions: '' })
    }
    const preview = recipes.previewRecipe({ format: 'faibots.bot-recipe', version: 1, profile: { name: 'Brief' },
      mcpServers: [{ name: 'Notes' }, { name: 'Reports' }] })
    const options = { connectorNames: ['Notes', 'Reports'], connectorReviews: preview.connectors.map(c => c.review!) }
    const [notes, reports] = mcp.list()
    const duplicate = { ...reports!, server: { ...reports!.server, id: 'duplicate', name: 'REPORTS' } }
    vi.spyOn(mcp, 'list').mockReturnValueOnce([notes!]).mockReturnValueOnce([notes!, reports!, duplicate])
    const create = vi.spyOn(store.bots, 'create')
    expect(() => recipes.importRecipe(preview.recipe, options)).toThrow(/refresh connections/i)
    expect(() => recipes.importRecipe(preview.recipe, options)).toThrow(/refresh connections/i)
    expect(() => recipes.importRecipe(preview.recipe, { ...options, connectorReviews: [...options.connectorReviews].reverse() })).toThrow(/refresh connections/i)
    expect(create).not.toHaveBeenCalled()
    expect(recipes.importRecipe(preview.recipe, options).mcpServerIds).toEqual([notes!.server.id, reports!.server.id])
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
      { ...recipe, version: 4 }, { ...recipe, soul: 'x'.repeat(100_001) },
      { ...recipe, memory: [{ tier: 'log', content: 'x'.repeat(4001) }] },
      { ...recipe, skills: [{ name: 'empty', content: '  ' }] },
      { ...recipe, ignored: 'x'.repeat(5 * 1024 * 1024) },
      { ...recipe, memory: [{ tier: 'profile', content: 'x'.repeat(15000) }, { tier: 'profile', content: 'x'.repeat(15000) }] }
    ]) expect(() => recipes.importRecipe(bad)).toThrow()
    expect(store.bots.list()).toHaveLength(count)
  })

  it('exports routine definitions only when selected and imports them disabled without runtime authority', () => {
    const source = store.bots.create({ name: 'Routine source', mcpServerIds: [] })
    const routine = store.routines.insert({ botId: source.id, name: 'Morning task', prompt: 'Read the reviewed local report', schedule: { kind: 'daily', time: '8:00', days: [5, 1, 1] }, enabled: true, webhookEnabled: true, createdBy: 'user', nextRunAt: 123,
      acceptance: { checks: [{ path: 'private-local-report.txt' }] } })
    store.routines.setWebhookTokenHash(routine.id, 'fixture-token-hash')
    store.routines.startRun({ routineId: routine.id, botId: source.id, trigger: 'webhook', status: 'done', startedAt: 1, summary: 'Private execution history' })
    expect(recipes.exportRecipe(source.id)).not.toHaveProperty('routines')
    const exported = recipes.exportRecipe(source.id, { includeRoutines: true })
    expect(exported.version).toBe(1)
    expect(exported.routines).toEqual([{ name: 'Morning task', prompt: 'Read the reviewed local report', schedule: { kind: 'daily', time: '08:00', days: [1, 5] } }])
    expect(JSON.stringify(exported)).not.toMatch(/fixture-token-hash|private-local-report|Private execution history|nextRunAt|webhookEnabled/)
    expect(JSON.stringify(exported)).not.toContain(routine.id)
    const declined = recipes.importRecipe(exported, { includeRoutines: false })
    expect(store.routines.list(declined.id)).toEqual([])
    const copy = recipes.importRecipe(exported, { includeRoutines: true })
    expect(store.routines.list(copy.id)).toMatchObject([{ name: 'Morning task', enabled: false, webhookEnabled: false, hasWebhookToken: false, createdBy: 'user', acceptance: null }])
    expect(store.routines.list(copy.id)[0]).not.toHaveProperty('nextRunAt')
    expect(store.routines.runs({ botId: copy.id })).toEqual([])
  })

  it('round-trips opted-in calendar routines through recipe version 2', () => {
    const source = store.bots.create({ name: 'Calendar source', mcpServerIds: [] })
    const schedule = { kind: 'monthly' as const, time: '07:30', dayOfMonth: 31, months: [1, 4, 7, 10] }
    store.routines.insert({ botId: source.id, name: 'Quarterly review', prompt: 'Read the selected report',
      schedule, enabled: true, webhookEnabled: true, nextRunAt: 123, createdBy: 'user' })

    expect(recipes.exportRecipe(source.id).version).toBe(1)
    const portable = recipes.exportRecipe(source.id, { includeRoutines: true })
    expect(portable.version).toBe(2)
    expect(portable.routines).toEqual([{ name: 'Quarterly review', prompt: 'Read the selected report', schedule }])
    const count = store.bots.list().length
    expect(() => recipes.importRecipe({ ...portable, version: 1 })).toThrow(/Monthly schedules require recipe format version 2/)
    expect(store.bots.list()).toHaveLength(count)
    expect(recipes.previewRecipe(portable).recipe.routines).toEqual(portable.routines)
    expect(store.routines.list(recipes.importRecipe(portable).id)).toEqual([])

    const copy = recipes.importRecipe(portable, { includeRoutines: true })
    const [saved] = store.routines.list(copy.id)
    expect(saved).toMatchObject({ schedule, enabled: false, webhookEnabled: false, hasWebhookToken: false })
    expect(saved?.nextRunAt).toBeUndefined()
    expect(store.routines.runs({ botId: copy.id })).toEqual([])
    expect(recipes.exportRecipe(copy.id, { includeRoutines: true })).toEqual(portable)
  })

  it('round-trips one-time instants through version 3 and imports them disabled', () => {
    const source=store.bots.create({name:'Single run bot'})
    const schedule={kind:'once' as const,at:Date.UTC(2027,2,20,6)}
    store.routines.insert({botId:source.id,name:'Handoff',prompt:'Check the handoff.',enabled:true,webhookEnabled:false,createdBy:'user',schedule,nextRunAt:schedule.at})
    const file=recipes.exportRecipe(source.id,{includeRoutines:true})
    expect(file.version).toBe(3)
    expect(()=>recipes.importRecipe({...file,version:2})).toThrow()
    const imported=recipes.importRecipe(file,{includeRoutines:true})
    expect(store.routines.list(imported.id)[0]).toMatchObject({enabled:false,schedule})
    expect(store.routines.list(imported.id)[0]?.nextRunAt).toBeUndefined()
  })

  it.each([
    { dayOfMonth: 0 }, { dayOfMonth: 32 }, { dayOfMonth: 1.5 }, { months: [] }, { months: [0, 13] },
    { months: ['1'] }, { time: '24:00' }, { timezone: 'UTC' }
  ])('rejects an invalid month rule before creating the bot: %j', patch => {
    const count = store.bots.list().length
    const schedule = { kind: 'monthly', time: '10:00', dayOfMonth: 1, months: [1, 4, 7, 10], ...patch }
    const recipe = { format: 'faibots.bot-recipe', version: 2, profile: { name: 'Invalid calendar' },
      routines: [{ name: 'Month check', prompt: 'Read the selected notes', schedule }] }
    expect(() => recipes.importRecipe(recipe, { includeRoutines: true })).toThrow(/not a faibots bot file/)
    expect(store.bots.list()).toHaveLength(count)
  })

  it('strips imported routine IDs, secrets, history, paths and activation fields before preview', () => {
    const input = { format: 'faibots.bot-recipe', version: 1, profile: { name: 'Portable' }, routines: [{
      name: 'Task', prompt: 'Review a local file path before enabling', schedule: { kind: 'manual' },
      id: 'foreign-id', botId: 'foreign-bot', enabled: true, webhookEnabled: true, webhookToken: 'fictional-token',
      webhookTokenHash: 'fictional-hash', runHistory: ['fictional-history'], workspaceDir: 'fictional-absolute-path',
      acceptance: { checks: [{ path: 'fictional-private-path' }] }, nextRunAt: 1
    }] }
    const before = store.bots.list().length
    const preview = recipes.previewRecipe(input)
    expect(store.bots.list()).toHaveLength(before)
    expect(preview.recipe.routines).toEqual([{ name: 'Task', prompt: 'Review a local file path before enabling', schedule: { kind: 'manual' } }])
    expect(JSON.stringify(preview.recipe)).not.toMatch(/foreign-id|foreign-bot|fictional-token|fictional-hash|fictional-history|fictional-absolute-path|fictional-private-path/)
    expect(preview.warnings.join(' ')).toMatch(/import disabled/)
    expect(preview.warnings.join(' ')).toMatch(/local time/)
    const imported = recipes.importRecipe(input, { includeRoutines: true })
    expect(store.routines.list(imported.id)[0]).toMatchObject({ enabled: false, webhookEnabled: false })
  })

  it.each([
    { kind: 'daily', time: '25:00', days: [1] }, { kind: 'daily', time: '08:00', days: [] },
    { kind: 'daily', time: '08:00', days: [8] }, { kind: 'daily', time: '08:00', days: [1], timezone: 'Invalid/Zone' },
    { kind: 'daily', time: '08:00', days: [1], timezone: 'UTC' }, { kind: 'interval', everyMinutes: 1 },
    { kind: 'interval', everyMinutes: 10081 }, { kind: 'interval', everyMinutes: 5.5 }, { kind: 'cron', expression: '* * * * *' }
  ])('rejects an unsupported or invalid portable schedule before creating a bot: %j', schedule => {
    const before = store.bots.list().length
    const input = { format: 'faibots.bot-recipe', version: 1, profile: { name: 'Invalid task' }, routines: [{ name: 'Task', prompt: 'Do work', schedule }] }
    expect(() => recipes.importRecipe(input, { includeRoutines: true })).toThrow(/not a faibots bot file/)
    expect(store.bots.list()).toHaveLength(before)
  })

  it('bounds routine definitions and task text, and leaves old recipes unchanged', () => {
    const input = { format: 'faibots.bot-recipe', version: 1, profile: { name: 'Portable' } }
    const routine = { name: 'Task', prompt: 'Do work', schedule: { kind: 'manual' } }
    const legacy = recipes.previewRecipe(input).recipe
    expect(legacy).not.toHaveProperty('routines')
    const count = store.bots.list().length
    for (const routines of [Array(21).fill(routine), [{ ...routine, prompt: 'x'.repeat(8001) }], [{ ...routine, prompt: ' ' }], [{ ...routine, timezone: 'UTC' }]])
      expect(() => recipes.importRecipe({ ...input, routines }, { includeRoutines: true })).toThrow()
    expect(store.bots.list()).toHaveLength(count)
    expect(recipes.previewRecipe(input).recipe).toEqual(legacy)
    const imported = recipes.importRecipe({ ...input, routines: Array(20).fill(routine) }, { includeRoutines: true })
    expect(store.routines.list(imported.id)).toHaveLength(20)
    expect(store.routines.list(imported.id).every(item => !item.enabled && !item.webhookEnabled)).toBe(true)
  })

  it('rolls back the new bot, skills and any routine already inserted after a later import failure', () => {
    const count = store.bots.list().length
    const beforeRoutines = store.routines.list()
    const insert = store.routines.insert.bind(store.routines)
    vi.spyOn(store.routines, 'insert').mockImplementationOnce(insert).mockImplementationOnce(() => { throw new Error('Fictional routine write failure') })
    const routine = { name: 'Task', prompt: 'Do work', schedule: { kind: 'manual' } }
    expect(() => recipes.importRecipe({ format: 'faibots.bot-recipe', version: 1, profile: { name: 'Failed transfer' },
      skills: [{ name: 'unique-transfer-skill', content: 'Fictional instructions' }], routines: [routine, routine] }, { includeRoutines: true })).toThrow(/routine write failure/)
    expect(store.bots.list()).toHaveLength(count)
    expect(store.routines.list()).toEqual(beforeRoutines)
    expect(skills.list().some(item => item.name === 'unique-transfer-skill')).toBe(false)
  })

  it('keeps verified installs distinct from namesakes and binds a copy to the current matches', () => {
    const { recipe, id, version, sha256 } = bundled.entries[0]!
    const original = recipes.importRecipe(recipe, { connectorNames: [] })
    expect(store.settings.get().marketplaceOrigins).toEqual({ [original.id]: { id, version, sha256 } })
    store.bots.update(original.id, { name: 'My researcher', availability: 'archived' })
    const other = recipes.importRecipe({ ...recipe, soul: 'My own instructions' }, { connectorNames: [] })
    expect(store.settings.get().marketplaceOrigins?.[other.id]).toBeUndefined()
    const preview = recipes.previewRecipe(recipe)
    expect(preview.duplicates?.matches).toEqual([
      { botId: original.id, name: 'My researcher', handle: original.handle, installedVersion: version },
      { botId: other.id, name: recipe.profile.name, handle: other.handle }
    ])
    expect(() => recipes.importRecipe(recipe, { connectorNames: [] })).toThrow(/separate copy/)
    store.bots.delete(other.id)
    expect(() => recipes.importRecipe(recipe, { connectorNames: [], copyReview: preview.duplicates!.review })).toThrow(/separate copy/)
    const copyReview = recipes.previewRecipe(recipe).duplicates!.review
    const copy = recipes.importRecipe(recipe, { connectorNames: [], copyReview })
    expect(copy.id).not.toBe(original.id)
    expect(() => recipes.importRecipe(recipe, { connectorNames: [], copyReview })).toThrow(/separate copy/)
    expect(store.bots.get(original.id)?.availability).toBe('archived')
    store.bots.delete(original.id)
    expect(store.settings.get().marketplaceOrigins).toEqual({ [copy.id]: { id, version, sha256 } })
    store.bots.delete(copy.id)
    expect(store.settings.get().marketplaceOrigins).toBeUndefined()
    expect(recipes.previewRecipe(recipe).duplicates).toBeUndefined()
  })

  it('rolls back the origin and bot even if cleanup fails, then allows a clean retry', () => {
    const { recipe } = bundled.entries.find(item => item.recipe.skills.length)!
    const save = skills.save.bind(skills)
    let orphanId = ''
    vi.spyOn(skills, 'save').mockImplementationOnce(input => { orphanId = save(input).id; throw new Error('Write failed') })
    vi.spyOn(skills, 'deleteOwnedBy').mockImplementationOnce(() => { throw new Error('Folder locked') })
    expect(() => recipes.importRecipe(recipe, { connectorNames: [] })).toThrow(/private files/)
    expect(store.bots.list()).toHaveLength(0)
    expect(store.settings.get().marketplaceOrigins).toBeUndefined()
    expect(orphanId).toBeTruthy()
    expect(skills.list()).toEqual([])
    expect(() => skills.get(orphanId)).toThrow(/not found/i)
    expect(skills.rescan()).toEqual([])
    const retry = recipes.importRecipe(recipe, { connectorNames: [] })
    expect(skills.list().map(s => s.ownerBotId)).toEqual(recipe.skills.map(() => retry.id))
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
