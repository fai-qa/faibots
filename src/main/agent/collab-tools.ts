// The collaboration tools (docs/ARCHITECTURE.md#handoffs and #tools): send_to_agent, list_bots, create_bot and
// pass_turn. They are registered into the shared ToolRegistry, so permissions and approval cards
// work as for any tool (create_bot asks first by default).

import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Bot, Conversation, Id, ModelRoute } from '@shared/domain'
import { billingRoute, kindInfo, resolveModelId } from '@shared/provider-catalog'
import { availabilityIssue, botInactive } from '@shared/bot-availability'
import type { EventBus, SkillService, Store, ToolContext, ToolRegistry } from '../contracts'
import { defineTool, errorResult, textResult, type PlatformToolDefinition } from '../tools/define'
import { buildHandleIndex, handlesOf } from './mentions'
import { SPECIALIST_JOB_KINDS, type SpecialistJobKind } from '@shared/specialist-work'
import { comparableRoute, type AssignmentSample, type JobComparison } from '../store/comparable-assignments'

/** What the collab tools need from the orchestrator. */
export interface CollabRuntime {
  /** Post `message` from ctx.bot to `target` in their exchange and wait for the reply. Throws CollabError. */
  askBot(ctx: ToolContext, target: Bot, message: string, reason?: string, jobKind?: SpecialistJobKind): Promise<{ reply: string; exchange: Conversation }>
  jobHistory(bot: Bot, conversationId: Id, comparison?: JobComparison): { running: number; remaining: number | null; medianMs: number | null; accepted: number; comparable?: AssignmentSample }
  /** Mark the turn as passed. A bot that was addressed may not pass. */
  markPassed(turnId: Id): 'passed' | 'no-turn' | 'must-answer'
}

/** A refusal the calling bot should read (unknown bot, loop, too deep, timeout…). */
export class CollabError extends Error {
  /** Text the failed bot wrote before it stopped; unfinished. */
  readonly partial: string | undefined
  readonly exchangeConversationId: Id | undefined
  constructor(message: string, partial?: string, exchangeConversationId?: Id) {
    super(message)
    this.partial = partial
    this.exchangeConversationId = exchangeConversationId
    this.name = 'CollabError'
  }
}

/** An admission refusal before a child engine or external effect ran. */
export class CollabRefusal extends CollabError {
  constructor(message: string, exchangeConversationId?: Id) {
    super(message, undefined, exchangeConversationId)
    this.name = 'CollabRefusal'
  }
}

/** Find a bot by @handle, name, first name or id. Undefined when unknown or ambiguous. */
export function findBot(bots: Bot[], query: string): Bot | undefined {
  const q = query.trim().replace(/^@/, '')
  if (!q) return undefined
  const byId = bots.find((b) => b.id === q)
  if (byId) return byId
  const id = buildHandleIndex(bots).get(q.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' '))
  return id ? bots.find((b) => b.id === id) : undefined
}

type Directory = Pick<Store, 'bots' | 'providers'>

/** Bind both the recipient and where their instructions will be sent. */
export function recipientRevision(store: Directory, bot: Bot) {
  const provider = store.providers.get(bot.model.providerId)
  return createHash('sha256').update(JSON.stringify([
    bot.id, bot.createdAt, bot.updatedAt, bot.name, bot.handle, bot.model, provider, bot.skillIds, bot.mcpServerIds, bot.toolPermissions, bot.availability
  ])).digest('hex')
}

/** Setup readiness can be inspected without starting a provider or probing an account. */
export function configuredRoute(store: Pick<Store, 'providers'>, route: ModelRoute | null) {
  if (!route) return undefined
  const provider = store.providers.get(route.providerId)
  if (!provider?.enabled || (kindInfo(provider.kind).needsApiKey && !provider.hasApiKey)) return undefined
  const modelId = resolveModelId(provider, route.modelId)
  return modelId ? { route, provider, modelId, billing: provider.kind === 'claude-code' ? 'check sign-in' : billingRoute(provider), label: `${modelId} via ${provider.label}` } : undefined
}

function alreadyNamed(ctx: ToolContext, bot: Bot, directory: Bot[]) {
  if (!ctx.addressedText || ctx.reviewedHandoff) return false
  // A quoted or ambiguous name still blocks a duplicate handoff, even though
  // it cannot route a chat turn. Include the sender when matching longer names.
  const source = ctx.addressedText.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  const index = buildHandleIndex(directory)
  const handles = [...index.keys()].sort((a, b) => b.length - a.length)
  const aliases = new Set(handlesOf(bot).map(item => item.handle))
  for (let at = source.indexOf('@'); at !== -1; at = source.indexOf('@', at + 1)) {
    const name = handles.find(handle => source.startsWith(handle, at + 1) &&
      !/^[\p{L}\p{M}\p{N}_-]/u.test(source.slice(at + 1 + handle.length)))
    if (name && aliases.has(name) && (index.get(name) ?? bot.id) === bot.id) return true
  }
  return false
}

export function reviewRecipient(store: Directory) {
  return (input: { to: string }, ctx: ToolContext) => {
    const directory = store.bots.list()
    const target = findBot(directory.filter(b => b.id !== ctx.bot.id), input.to)
    if (!target || botInactive(target) || alreadyNamed(ctx, target, directory)) return undefined
    const provider = store.providers.get(target.model.providerId)
    const route = provider ? `${resolveModelId(provider, target.model.modelId)} via ${provider.label}` : 'model unavailable'
    return {
      label: `${target.name} (@${target.handle}) · ${route}`,
      revision: recipientRevision(store, target)
    }
  }
}

const directoryLine = (b: Bot) =>
  `- @${b.handle}: ${b.name}${b.label ? `, ${b.label}` : ''}${b.isPrimary ? ' (primary bot)' : ''}${b.description ? `. ${b.description}` : ''}`

const jobRequirements = {
  jobKind: z.enum(SPECIALIST_JOB_KINDS).optional().describe('Type of specialist work requested. Use the same kind when listing and assigning, or omit for an unclassified job.'),
  requiredSkills: z.array(z.string().trim().min(1).max(120)).max(16).optional().describe('Exact skill names this assignment requires'),
  requiredTools: z.array(z.string().trim().min(1).max(128)).max(16).optional().describe('Tool names the specialist must be allowed to use')
}

function comparisonLine(kind: SpecialistJobKind, sample?: AssignmentSample): string {
  if (!sample?.count) return `Comparable ${kind} history is unknown for this chat, model and provider.`
  const usage = sample.medianTokens === null ? 'Token use unknown.' :
    `Median ${sample.medianTokens} total tokens across ${sample.metered} metered child ${sample.metered === 1 ? 'turn' : 'turns'}.`
  return `Recent comparable ${kind} assignments in this chat on this model and provider (up to 20): ${sample.count} answered. ` +
    `Median turnaround ${sample.medianMs} ms. ${usage} Owner-accepted team jobs: ${sample.acceptedTeamJobs}. Individual accuracy and spend unknown.`
}

export function collabTools(deps: { store: Pick<Store, 'bots' | 'providers' | 'settings' | 'conversations'>; skills: SkillService; tools: Pick<ToolRegistry, 'forTurn'>; bus: EventBus; runtime: CollabRuntime }): PlatformToolDefinition[] {
  const others = (self: Id) => deps.store.bots.list().filter((b) => b.id !== self && !b.hidden && !botInactive(b))
  const configuredModel = (route: ModelRoute | null) => configuredRoute(deps.store, route)
  const newBotModel = (creator: Bot) =>
    configuredModel(deps.store.settings.get().defaultModel) ?? configuredModel(creator.model)

  async function missingCapabilities(caller: Bot, bot: Bot, requirements: { requiredTools?: string[] | undefined; requiredSkills?: string[] | undefined }, cacheOnly = false): Promise<string[]> {
    const missing: string[] = []
    if (!configuredModel(bot.model)) missing.push('model needs setup')
    if (requirements.requiredTools?.length) {
      // Check the tool set that the specialist would actually see in the exchange.
      // Previewing a role for the directory must not open a new conversation.
      const exchange = deps.store.conversations.findExchange(caller.id, bot.id) ?? {
        id: '', kind: 'exchange', title: '', botIds: [caller.id, bot.id], notes: '',
        lastEntryAt: 0, unreadCount: 0, createdAt: 0, updatedAt: 0
      } satisfies Conversation
      const available = await deps.tools.forTurn({ bot, conversation: exchange, inGroup: false, cacheOnly })
      for (const name of requirements.requiredTools) {
        const allowed = available.some((tool) => tool.name === name)
        if (!allowed) missing.push(`tool ${name} unavailable`)
      }
    }
    if (requirements.requiredSkills?.length) {
      const available = deps.skills.list(bot.id)
      for (const name of requirements.requiredSkills) {
        const matches = available.filter(skill => skill.name.toLowerCase() === name.toLowerCase())
        if (matches.length !== 1) missing.push(`skill ${name} ${matches.length ? 'ambiguous' : 'unavailable'}`)
      }
    }
    return missing
  }

  const sendToAgent = defineTool({
    name: 'send_to_agent',
    description:
      "Ask another of the user's bots for help and wait for its answer, which comes back as this tool's result. " +
      'Use it when a task fits another bot better (see list_bots). Write the message so it stands on its own: ' +
      'the other bot does not see this conversation. It answers with its own memory, skills and tools.',
    schema: z.object({
      to: z.string().min(1).describe('The bot to ask: its @handle or name'),
      message: z.string().min(1).describe('The job and the context needed to perform it'),
      reason: z.string().trim().min(1).max(500).optional().describe('Brief reason this bot fits this job'),
      deliverable: z.string().trim().min(1).max(1000).optional().describe('Expected output and how it will be checked'),
      ...jobRequirements
    }),
    source: 'faibots',
    defaultPermission: 'always',
    activityLabel: 'Messaging another bot',
    reviewTarget: reviewRecipient(deps.store),
    summarize: (input) => `Message ${input.to}: ${input.message.slice(0, 300)}`,
    async execute(input, ctx) {
      const directory = deps.store.bots.list()
      const candidates = directory.filter((b) => b.id !== ctx.bot.id)
      const target = findBot(candidates, input.to)
      if (!target) {
        const known = others(ctx.bot.id).map((b) => `@${b.handle}`).join(', ')
        return {
          ...errorResult(`There is no single bot called "${input.to}".${known ? ` Bots you can ask: ${known}.` : ' There are no other bots yet.'}`),
          refusedBeforeRun: true
        }
      }
      try {
        const issue = availabilityIssue(target)
        if (issue) throw new CollabRefusal(issue)
        if (alreadyNamed(ctx, target, directory)) throw new CollabRefusal('Use the @ menu to request help from this specialist.')
        if (deps.runtime.jobHistory(target, ctx.conversation.id).remaining === 0) throw new CollabRefusal(`@${target.handle} reached its daily limit for automatic runs.`)
        const revision = recipientRevision(deps.store, target)
        const reviewed = ctx.reviewedHandoff?.recipient
        if (reviewed && (reviewed.botId !== target.id || reviewed.revision !== revision))
          throw new CollabRefusal('The selected specialist changed. Review this request again.')
        const missing = await missingCapabilities(ctx.bot, target, input)
        const current = deps.store.bots.get(target.id)
        if ((ctx.grantsCurrent && !ctx.grantsCurrent()) || (ctx.selectedResultAvailable && !ctx.selectedResultAvailable()))
          throw new CollabRefusal('Access changed while checking the assignment. Review the current permissions.')
        if (!current || recipientRevision(deps.store, current) !== revision)
          throw new CollabRefusal('The recipient or model changed while checking access. Review the current recipient.')
        if (missing.length) throw new CollabRefusal(`Cannot assign this job to @${target.handle}: ${missing.join(', ')}.`)
        const brief = input.deliverable ? `${input.message}\n\nExpected result: ${input.deliverable}` : input.message
        const { reply, exchange } = await deps.runtime.askBot(ctx, target, brief, input.reason, input.jobKind)
        return textResult(`${target.name} (@${target.handle}) replied:\n\n${reply}`, {
          title: `Messaged ${target.name}`,
          exchangeConversationId: exchange.id
        })
      } catch (err) {
        if (err instanceof CollabError && (err.partial || err.exchangeConversationId)) {
          const body = err.partial
            ? `${err.message}\n\nPartial, unfinished text ${target.name} wrote before it stopped:\n\n${err.partial}`
            : err.message
          return {
            ...errorResult(body),
            ...(err instanceof CollabRefusal && { refusedBeforeRun: true }),
            ...(err.exchangeConversationId && {
              display: { title: `Messaged ${target.name}`, exchangeConversationId: err.exchangeConversationId }
            })
          }
        }
        const refused = err instanceof CollabRefusal
        return { ...errorResult(err instanceof Error ? err.message : String(err)), ...(refused && { refusedBeforeRun: true }) }
      }
    }
  })

  const listBots = defineTool({
    name: 'list_bots',
    description: "List the user's other bots and compare candidates before assigning work. Supply a jobKind to compare observed turnaround and measured token use on similar jobs in this chat. Reuse that jobKind when assigning.",
    schema: z.object(jobRequirements),
    source: 'faibots',
    defaultPermission: 'always',
    activityLabel: 'Looking up the other bots',
    summarize: () => 'List the other bots',
    async execute(input, ctx) {
      const bots = others(ctx.bot.id)
      if (bots.length === 0) return textResult('There are no other bots yet. You can propose one with create_bot.')
      const rows = await Promise.all(bots.map(async (bot) => {
        const model = configuredModel(bot.model)
        const route = input.jobKind && model && comparableRoute(model.provider, model.modelId, model.route.effort, model.route.speed)
        const comparison = input.jobKind && route ? { kind: input.jobKind, ...route } : undefined
        const history = deps.runtime.jobHistory(bot, ctx.conversation.id, comparison)
        const skills = deps.skills.list(bot.id).map((skill) => skill.name)
        const missing = input.requiredSkills?.length || input.requiredTools?.length ? await missingCapabilities(ctx.bot, bot, input, true) : []
        return [directoryLine(bot), model ? `Model configured: ${model.label}` : 'Model needs setup',
          `Running assignments: ${history.running}`,
          ...(model ? [`Billing configuration: ${model.billing}`] : []),
          ...(history.remaining !== null ? [`Automatic runs left today: ${history.remaining}`] : []),
          ...(input.jobKind ? [comparisonLine(input.jobKind, history.comparable)] : []),
          ...(!input.jobKind && history.medianMs !== null ? [`Recent median reply across all job kinds and models in this chat: ${Math.ceil(history.medianMs/1000)}s`] : []),
          ...(!input.jobKind && history.accepted ? [`Owner-accepted team jobs involving this bot across all job kinds in this chat: ${history.accepted}`] : []),
          ...(skills.length ? [`Skills: ${skills.join(', ')}`] : []),
          ...(missing.length ? [`Cannot take this job: ${missing.join(', ')}`] : [])].join(' | ')
      }))
      return textResult(rows.join('\n'))
    }
  })

  const createBot = defineTool({
    name: 'create_bot',
    description:
      'Propose a new bot for the user, for example a specialist you keep needing. The user approves it first. ' +
      'Give it a clear name, a short label, a one-sentence description other bots will read, and a soul: ' +
      'its persona, voice, values and way of working, in Markdown.',
    schema: z.object({
      name: z.string().min(1).max(80).describe('Display name, e.g. "Researcher"'),
      label: z.string().max(80).optional().describe('Short role, e.g. "Research, sources"'),
      description: z.string().max(500).optional().describe('One or two sentences: what it is for'),
      soul: z.string().max(20_000).optional().describe('Its persona in Markdown')
    }),
    source: 'faibots',
    defaultPermission: 'ask',
    activityLabel: 'Creating a new bot',
    summarize: (input, ctx) => {
      const model = newBotModel(ctx.bot)
      return `Create a new bot "${input.name}"${input.label ? ` (${input.label})` : ''}${input.description ? `: ${input.description}` : ''}. ` +
        (model ? `Model: ${model.label}.` : 'Model setup required.')
    },
    async execute(input, ctx) {
      const existing = deps.store.bots.list().find((bot) => bot.name.trim().toLowerCase() === input.name.trim().toLowerCase())
      if (existing) return textResult(`A bot named ${existing.name} already exists (@${existing.handle}). Check its role before assigning. No bot was created.`)
      const configured = newBotModel(ctx.bot)
      const bot = deps.store.bots.create({
        name: input.name,
        ...(input.label !== undefined && { label: input.label }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.soul !== undefined && { soul: input.soul }),
        model: configured?.route ?? { providerId: '', modelId: '' },
        mcpServerIds: [],
        isPrimary: false
      })
      deps.bus.emit('bots:changed', { bots: deps.store.bots.list() })
      const model = configured ? ` Model configured: ${configured.label}.` : ' Its model needs setup in its profile before it can answer.'
      return textResult(`Created ${bot.name} (@${bot.handle}).${model}`)
    }
  })

  const passTurn = defineTool({
    name: 'pass_turn',
    description:
      'In a group chat, pass instead of replying when you have nothing useful to add (this is the normal choice when nobody asked you). ' +
      'After calling it, end your turn without writing anything.',
    schema: z.object({ reason: z.string().max(200).optional().describe('Optional, for yourself') }),
    source: 'faibots',
    defaultPermission: 'always',
    activityLabel: 'Passing',
    isAvailable: (ctx) => ctx.inGroup,
    summarize: () => 'Pass this turn',
    async execute(_input, ctx) {
      const outcome = deps.runtime.markPassed(ctx.turnId)
      if (outcome === 'must-answer') return errorResult('You were addressed directly, so you cannot pass. Write your reply instead.')
      if (outcome === 'no-turn') return errorResult('There is no turn to pass right now.')
      return textResult('You passed. End your turn now without writing a reply.')
    }
  })

  return [sendToAgent, listBots, createBot, passTurn]
}
