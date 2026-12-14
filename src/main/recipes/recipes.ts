// Recipes contain portable instructions, never provider credentials or connector configuration.
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { transaction } from '../store/db'
import type { PlatformStore } from '../store'
import { verifiedMarketplaceRecipe } from '../marketplace/catalog'
import { AVATAR_SHAPES, BOT_COLORS, MAX_SKILL_CHARS, MAX_SKILLS_PER_BOT, MAX_ROUTINES_PER_BOT, MAX_ROUTINE_PROMPT_CHARS, MIN_ROUTINE_INTERVAL_MINUTES, type BotRecipe, type Id } from '@shared/domain'
import { MAX_RECIPE_BYTES, type RecipePreview, type RecipeTransferOptions } from '@shared/recipes'
import type { McpHost, RecipeService } from '../contracts'
import { normalizeSchedule } from '@shared/routines'
import type { PlatformMemoryService } from '../memory/memory'
import { MAX_SKILL_DESCRIPTION, slugifySkillName, uniqueName } from '../skills/naming'
import type { PlatformSkillService } from '../skills/skills'

const MAX_PROFILE_CHARS = 20_000
const REVIEW_CONNECTIONS = 'A selected connection changed or needs review. Refresh connections and choose only available connectors you trust.'
const LOCAL_TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/
// This scheduler uses the receiving computer's local wall clock. Reject timezone fields
// rather than silently importing a time in a different zone. Strip outer runtime metadata.
const portableSchedule = z.discriminatedUnion('kind', [
  z.object({ kind:z.literal('once'), at:z.number().int().safe() }).strict(),
  z.object({ kind: z.literal('manual') }).strict(),
  z.object({ kind: z.literal('interval'), everyMinutes: z.number().int().min(MIN_ROUTINE_INTERVAL_MINUTES).max(7 * 24 * 60) }).strict(),
  z.object({ kind: z.literal('daily'), time: z.string().regex(LOCAL_TIME), days: z.array(z.number().int().min(0).max(6)).min(1).max(7) }).strict(),
  z.object({
    kind: z.literal('monthly'), time: z.string().regex(LOCAL_TIME), dayOfMonth: z.number().int().min(1).max(31),
    months: z.array(z.number().int().min(1).max(12)).min(1).max(12)
  }).strict()
]).transform(normalizeSchedule)
const portableRoutine = z.object({
  name: z.string().trim().min(1).max(80), prompt: z.string().trim().min(1).max(MAX_ROUTINE_PROMPT_CHARS),
  schedule: portableSchedule, timezone: z.never().optional()
})
const recipeSchema = z.object({
  format: z.literal('faibots.bot-recipe'), version: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  profile: z.object({
    name: z.string().trim().min(1).max(80), label: z.string().max(200).default(''),
    description: z.string().max(4000).default(''),
    avatarColor: z.enum(BOT_COLORS).catch('blue'), avatarShape: z.enum(AVATAR_SHAPES).catch('blob')
  }),
  soul: z.string().max(100_000).default(''),
  memory: z.array(z.object({
    tier: z.enum(['profile', 'log']).default('log'), content: z.string().max(MAX_PROFILE_CHARS),
    createdAt: z.string().max(64).optional()
  }).refine(m => m.tier !== 'log' || m.content.length <= 4000, 'A memory fact is at most 4000 characters')).max(5000).default([]),
  skills: z.array(z.object({
    name: z.string().min(1).max(200), description: z.string().max(MAX_SKILL_DESCRIPTION).default(''),
    content: z.string().min(1).max(MAX_SKILL_CHARS).refine(s => !!s.trim(), 'A skill needs instructions')
  })).max(MAX_SKILLS_PER_BOT).default([]),
  mcpServers: z.array(z.object({ name: z.string().trim().min(1).max(200), description: z.string().max(4000).optional() })).max(250).default([]),
  connectorScope: z.enum(['all', 'selected']).optional(),
  routines: z.array(portableRoutine).max(MAX_ROUTINES_PER_BOT).optional(),
  toolPermissions: z.record(z.string().min(1).max(250), z.enum(['always', 'ask', 'never'])).refine(p => Object.keys(p).length <= 500, 'Too many permissions').optional()
}).refine(r => r.memory.filter(m => m.tier === 'profile').reduce((n, m) => n + m.content.length + 2, 0) <= MAX_PROFILE_CHARS + 2,
  'The combined profile memory is too large')
  .refine(r => r.version === 3 || !r.routines?.some(routine => routine.schedule.kind === 'once'),
    { path: ['version'], message: 'One-time schedules require recipe format version 3.' })
  .refine(r => r.version >= 2 || !r.routines?.some(routine => routine.schedule.kind === 'monthly'),
    { path: ['version'], message: 'Monthly schedules require recipe format version 2.' })

const optionsSchema = z.object({
  includeProfileMemory: z.boolean().optional(), includeLogMemory: z.boolean().optional(), includeRoutines: z.boolean().optional(),
  copyReview: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  connectorNames: z.array(z.string().min(1).max(200)).max(250).optional(),
  connectorReviews: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(250).optional(),
  permissionOverrides: z.record(z.string().min(1).max(250), z.enum(['ask', 'never'])).optional()
}).strict()

function parseRecipe(input: unknown): BotRecipe {
  let json: string | undefined
  try { json = JSON.stringify(input) } catch { throw new Error('This is not a faibots bot file: invalid JSON.') }
  if (!json || Buffer.byteLength(json, 'utf8') > MAX_RECIPE_BYTES) throw new Error('Bot files must be 5 MB or smaller.')
  const parsed = recipeSchema.safeParse(input)
  if (!parsed.success) throw new Error('This is not a faibots bot file: ' + z.prettifyError(parsed.error))
  return parsed.data
}

export function createRecipeService(deps: {
  store: Pick<PlatformStore, 'db' | 'bots' | 'settings' | 'routines'>; memory: PlatformMemoryService; skills: PlatformSkillService; mcp: Pick<McpHost, 'list'>
}): RecipeService {
  const { store, memory, skills, mcp } = deps
  // Keep the key in this service. Neither connector IDs nor a guessable digest
  // of private settings should cross the preview boundary.
  const reviewKey = randomBytes(32)
  const inspect = (input: unknown) => {
    const recipe = parseRecipe(input)
    const bundled = verifiedMarketplaceRecipe(input, recipe.profile.name)
    const { example, identity, guidance } = bundled ?? {}
    const servers = mcp.list().map(s => s.server)
    const { toolPermissions: defaults, marketplaceOrigins } = store.settings.get()
    const matches = identity ? store.bots.list().flatMap(({ id, name, handle }) => {
      const origin = marketplaceOrigins?.[id]
      const installedVersion = origin?.id === identity.id ? origin.version : undefined
      if (!installedVersion && name.toLowerCase() !== recipe.profile.name.toLowerCase()) return []
      return [{ botId: id, name, handle, installedVersion }]
    }) : []
    const duplicates = matches.length ? {
      matches, review: createHmac('sha256', reviewKey).update(JSON.stringify([identity, matches])).digest('hex')
    } : undefined
    const all = recipe.connectorScope === 'all' || (recipe.connectorScope === undefined && !recipe.mcpServers.length)
    const names = [...new Set((all ? servers : recipe.mcpServers).map(s => s.name))]
    const recipeDigest = names.length ? createHash('sha256').update(JSON.stringify(recipe)).digest('hex') : ''
    const available = new Map<string, { id: Id; review: string }>()
    const connectors: RecipePreview['connectors'] = names.map(name => {
      const matches = servers.filter(s => s.name.toLowerCase() === name.toLowerCase())
      if (matches.length > 1) return { name, status: 'ambiguous' }
      const server = matches[0]
      if (!server) return { name, status: 'missing' }
      if (!server.enabled) return { name, status: 'disabled' }
      // Include the local ID and configuration, even when two edits share a timestamp.
      const review = createHmac('sha256', reviewKey).update(JSON.stringify([recipeDigest, name, server])).digest('hex')
      available.set(name, { id: server.id, review })
      return { name, status: 'available', review }
    })
    const preview: RecipePreview = {
      recipe, connectors, ...(example && { example }), ...(guidance && { guidance }), ...(duplicates && { duplicates }),
      memory: { profile: recipe.memory.filter(m => m.tier === 'profile').length, log: recipe.memory.filter(m => m.tier === 'log').length },
      permissions: Object.entries(recipe.toolPermissions ?? {}).map(([toolName, requested]) => ({ toolName, requested,
        effective: defaults[toolName] === 'never' || requested === 'never' ? 'never' : 'ask',
        ...(defaults[toolName] === 'never' && { locked: true }) })),
      warnings: [
        'Provider accounts, keys, connector commands and chat history are not imported. Check the model in Profile before chatting.',
        'Review the instructions and any included memory before sharing. Free text may contain personal information.',
        ...(all ? ['This bot requests all connectors. Choose the local connectors to give the new bot.'] : []),
        ...(connectors.some(c => c.status !== 'available') ? ['Missing, disabled or ambiguous connectors will be omitted.'] : []),
        'Imported tool overrides ask for approval or deny access. Other tools use your local defaults.',
        ...(recipe.routines?.length ? ['Routine definitions are optional and import disabled, with webhooks off. Nothing is scheduled until you review and enable it.',
          'Times use this computer’s local time. Review every task for personal information, absolute file paths and commands that depend on another machine. Tokens, run history and prior acceptance evidence are excluded.'] : [])
      ]
    }
    return { preview, available, identity }
  }

  return {
    previewRecipe: input => inspect(input).preview,
    exportRecipe(botId: Id, inputOptions?: RecipeTransferOptions) {
      const options = optionsSchema.parse(inputOptions ?? {})
      const bot = store.bots.get(botId)
      if (!bot) throw new Error('Bot not found')
      const profile = options.includeProfileMemory ? memory.getProfile(botId).content.trim() : ''
      const facts = options.includeLogMemory ? memory.list(botId).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)) : []
      const selectedIds = bot.mcpServerIds
      const routines = options.includeRoutines
        ? store.routines.list(botId).map(({ name, prompt, schedule }) => ({ name, prompt, schedule }))
        : undefined
      const recipe: BotRecipe = {
        format: 'faibots.bot-recipe', version: routines?.some(r => r.schedule.kind === 'once') ? 3 : routines?.some(routine => routine.schedule.kind === 'monthly') ? 2 : 1,
        profile: { name: bot.name, label: bot.label, description: bot.description, avatarColor: bot.avatar.color, avatarShape: bot.avatar.shape },
        soul: bot.soul,
        memory: [...(profile ? [{ tier: 'profile' as const, content: profile }] : []),
          ...facts.map(f => ({ tier: 'log' as const, content: f.text, createdAt: new Date(f.createdAt).toISOString() }))],
        skills: skills.list(botId).map(s => { const full = skills.get(s.id); return { name: full.name, description: full.description, content: full.body } }),
        mcpServers: selectedIds === 'all' ? [] : mcp.list().map(s => s.server).filter(s => selectedIds.includes(s.id)).map(s => ({ name: s.name })),
        connectorScope: selectedIds === 'all' ? 'all' : 'selected',
        toolPermissions: { ...bot.toolPermissions },
        ...(routines && { routines })
      }
      return parseRecipe(recipe)
    },
    importRecipe(input: unknown, inputOptions?: RecipeTransferOptions) {
      const options = optionsSchema.parse(inputOptions ?? {})
      const { preview, available, identity } = inspect(input)
      if (options.copyReview !== preview.duplicates?.review) {
        throw new Error('The matching bots changed. Refresh the review before adding a separate copy.')
      }
      const recipe = preview.recipe
      const selected = options.connectorNames ?? [...available.keys()]
      if (options.connectorReviews && options.connectorReviews.length !== options.connectorNames?.length) throw new Error(REVIEW_CONNECTIONS)
      // Direct imports without an explicit selection retain their snapshot default.
      // Reviewed imports must bind every checked name to this exact local server.
      const ids = new Set<Id>()
      for (const [index, name] of selected.entries()) {
        const grant = available.get(name)
        if (!grant || (options.connectorNames && grant.review !== options.connectorReviews?.[index])) throw new Error(REVIEW_CONNECTIONS)
        ids.add(grant.id)
      }
      const permissions = Object.fromEntries(preview.permissions.map(p => [p.toolName, p.effective]))
      for (const [name, mode] of Object.entries(options.permissionOverrides ?? {})) {
        if (!Object.hasOwn(permissions, name)) throw new Error('Only permissions requested by the bot can be changed during import.')
        if (mode !== 'never' && preview.permissions.some(p => p.toolName === name && p.locked)) throw new Error('Local denied permissions cannot be changed during bot import.')
        permissions[name] = mode
      }
      // Publish the bot, its import history, memory and optional routines together.
      // A process exit rolls back the outer savepoint. Private files require a live owner.
      let importedId: Id | undefined
      try {
        return transaction(store.db, () => {
          const bot = store.bots.create({
            name: recipe.profile.name, label: recipe.profile.label, description: recipe.profile.description, soul: recipe.soul,
            avatar: { color: recipe.profile.avatarColor, shape: recipe.profile.avatarShape }, isPrimary: false,
            mcpServerIds: [...ids], toolPermissions: permissions
          })
          importedId = bot.id
          if (identity) {
            store.settings.update({ marketplaceOrigins: { ...store.settings.get().marketplaceOrigins, [bot.id]: identity } })
          }
          const profile = options.includeProfileMemory ? recipe.memory.filter(m => m.tier === 'profile').map(m => m.content.trim()).filter(Boolean).join('\n\n') : ''
          if (profile) memory.setProfile(bot.id, profile)
          if (options.includeLogMemory) for (const entry of recipe.memory.filter(m => m.tier === 'log')) {
            const text = entry.content.trim()
            if (!text) continue
            const createdAt = entry.createdAt ? Date.parse(entry.createdAt) : NaN
            memory.add({ botId: bot.id, text, createdBy: 'user', ...(Number.isFinite(createdAt) && { createdAt }) })
          }
          const names = new Set<string>()
          for (const skill of recipe.skills) {
            const name = uniqueName(slugifySkillName(skill.name) || 'skill', n => names.has(n))
            skills.save({ name, description: skill.description.trim() || 'Imported with ' + recipe.profile.name, body: skill.content, ownerBotId: bot.id })
            names.add(name)
          }
          if (options.includeRoutines) for (const routine of recipe.routines ?? []) {
            // Portable definitions have no authority to schedule, call a webhook, carry old
            // acceptance receipts or select machine-specific workspace configuration.
            store.routines.insert({ ...routine, botId: bot.id, enabled: false, webhookEnabled: false, createdBy: 'user' })
          }
          return store.bots.get(bot.id)!
        })
      } catch (error) {
        if (importedId) {
          try { skills.deleteOwnedBy(importedId) }
          catch { throw new Error('The bot could not be added. Its private files may remain on disk. Close the review and try again.') }
        }
        throw error
      }
    }
  }
}
