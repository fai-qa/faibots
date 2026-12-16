// See docs/ARCHITECTURE.md#routing. The runtime enforces participation and budgets.
// Only the optional first-round router asks a model to suggest group recipients.
//
//   dm        every user message gives the bot one turn.
//   group     every user message starts a cascade of rounds. Round 1: @mentioned bots must answer;
//             @everyone/@all addresses all members; nobody addressed -> the group policy (open:
//             everyone may answer or pass; mentions: the primary bot answers; router: a direct
//             model call picks). Later rounds offer the bots' new posts to the other members
//             (mentioned bots must answer; in open policy the rest may answer or pass). At most
//             maxRounds rounds and maxBotPosts bot posts; the last round is "winding down";
//             a round without posts ends the cascade.
//   exchange  a bot's send_to_agent posts into the exchange with the other bot, runs that bot's
//             turn there and waits for its reply (chain depth ≤ 3, no loops, 10 minute timeout).
//
// A bot runs one turn at a time per conversation (SerialQueues). Stop cancels every running and
// queued turn of a conversation, and through the signals every exchange those turns opened.
//
// Every turn that reaches a model is written to the turn log with what started it (user, group,
// agent, routine) and its tokens. Automatic turns (agent, routine) first check the bot's daily run
// limit, so a routine or a chatty bot cannot spend a whole allowance unattended.
import { resolveToolAccess } from '@shared/permission-presets'

import { createHash, randomUUID } from 'node:crypto'
import { pinBotWorkspace } from '../store/workspaces'
import { WORKSPACE_CHANGED } from '../tools/selected-result'
import {
  DEFAULT_GROUP_SETTINGS,
  MAX_GROUP_BOTS,
  type Bot,
  type BotPhase,
  type Conversation,
  type Entry,
  type GroupSettings,
  type GroupTurnPolicy,
  type Id,
  type ManifestLiteSource,
  type TurnTrigger
} from '@shared/domain'
import { MAX_ASKS_PER_CHAIN } from '@shared/work-brief'
import { availabilityIssue, botInactive } from '@shared/bot-availability'
import type { SendMessageRequest } from '@shared/ipc'
import type { AutomatedRunResult, ConnectorRef, Runtime, Services, ToolContext, ToolDefinition, ToolResult } from '../contracts'
import type { EngineKind } from '../providers/catalog'
import type { RuntimeProviders } from '../providers/provider-service'
import type { ToolCallRequest } from '../providers/types'
import type { PlatformStore } from '../store'
import { backgroundAnchor, createDelegationRepo, type AssignmentRoot, type DelegationLease } from '../store/delegations'
import { errorResult } from '../tools/define'
import { MAX_RESULT_CHARS, truncateText } from '../tools/registry'
import { nativeActionId } from '../tools/action-executor'
import { CollabError, CollabRefusal, collabTools, findBot, recipientRevision, type CollabRuntime } from './collab-tools'
import { attachmentContext, projectSelections, safeModelId, saveTurnContext } from '../store/turn-context'
import { startOfLocalDay } from '../store/turns'
import { comparableAssignments, comparableRoute, type JobComparison } from '../store/comparable-assignments'
import type { SpecialistJobKind } from '@shared/specialist-work'
import { MAIN_BOT_NAME } from '../store/bots'
import { workBriefs } from '../store/work-briefs'
import { BackgroundAssignments } from './delegation-tools'
import { projectReplyOrigin, projectResultForEntry, projectResultOrigin, queueProjectReply } from '../store/project-result-requests'
import { IncompleteTurnError, type TurnEngine } from './engine'
import { inOrdinaryPrompt, speakerName } from './history'
import { LiveStates } from './live-state'
import { MAX_SPECIALISTS, type TeamRequest } from '@shared/team'
import type { SkillSelection } from '@shared/selected-skills'
import { checkSelections, reviewSelections, supplySkills } from './selected-skills'
import { AT_SIGN } from '@shared/mentions'
import { addressedMembers, coordinatorGuard, currentRecipient, requestHelp, reviewedTeam, teamReceipt } from './team'
import { buildSystemPrompt, turnNote } from './prompt'
import { nameForModels } from '@shared/profile-name'
import { checkModelPreferences } from '../providers/model-preferences'
import { SerialQueues } from './queue'
import { routeMessage } from './router'
import { TurnRecorder, toolStatus, resultPreview, SELECTED_RESULT_ERROR, SELECTED_RESULT_WITHHELD } from './turn-recorder'

export const MAX_CHAIN_DEPTH = 3
/** send_to_agent calls one turn may make. */
export const MAX_ASKS_PER_TURN = MAX_SPECIALISTS
/** send_to_agent calls one chain may make in total, across every level of asking. */
export { MAX_ASKS_PER_CHAIN }
export const EXCHANGE_TIMEOUT_MS = 10 * 60_000
const SHUTDOWN_WAIT_MS = 4_000

export type RuntimeDeps = Omit<Services, 'providers' | 'runtime' | 'routines' | 'webhooks' | 'missions' | 'store'> &
  { providers: RuntimeProviders; store: PlatformStore }

export interface RuntimeOptions {
  engines: Record<EngineKind, TurnEngine>
  exchangeTimeoutMs?: number
  now?: () => Date
}

export interface TurnOutcome {
  turnId?: Id
  /** 'limited': an automatic turn was refused by the bot's daily run limit. */
  status: 'sent' | 'pass' | 'error' | 'cancelled' | 'skipped' | 'limited'
  posts: Entry[]
  error?: string
  needsReconciliation?: boolean
  /** A required skill was refused before the recipient's engine started. */
  skillRefused?: boolean
  lateReply?: string
}

interface TurnRequest {
  expectedWorkspace?: string
  team?: TeamRequest
  selectedSkills?: SkillSelection[]
  /** Preserve ordinary catch-up without borrowing a newer message's permissions. */
  triggerSeq?: number
  handoffLocked?: boolean
  interactive?: boolean
  /** What started the turn: the turn log and the daily limit use it. */
  trigger: TurnTrigger
  /** Identifies the automation that actually ran, even with other turns queued in this chat. */
  triggerEntryId?: Id
  mustAnswer: boolean
  isWindingDown?: boolean
  inGroup: boolean
  chain: Id[]
  /** Selected sources for this turn (manifest-lite, FJ-09); only mission runs set it. */
  projectRun?: { projectId: Id; runId: Id }
  /** A single input for a scoped task sharing a chat or exchange transcript. */
  isolatedInputId?: Id
  inheritedSource?: ToolContext['selectedResultAvailable']
  grantsCurrent?: ToolContext['grantsCurrent']
  manifestLite?: { sources: ManifestLiteSource[] }
  readProjectNote?: ToolContext['readProjectNote']
  /** Aborts the turn from outside (the asking bot's turn, the exchange timeout). */
  parentSignal?: AbortSignal
  cascade?: Cascade
  root?: AssignmentRoot
  userRequest?: { id: Id; seq: number }
  wake?: { id: string; revision: number; entryId: string }
  assignment?: { lease: DelegationLease; questionId: Id; questionSeq: number; revision: string; origin: NonNullable<Conversation['origin']> }
}

interface ActiveTurn {
  turnId: Id
  bot: Bot
  conversationId: Id
  recorder: TurnRecorder
  mustAnswer: boolean
  passed: boolean
  abort: AbortController
  waiting: number
  beforeWaiting?: { phase: BotPhase; activity?: string }
  asks: number
  projectRun?: TurnRequest['projectRun']
  projectScoped?: boolean
  root: AssignmentRoot
  unresolvedActions: Set<string>
}

/** One user message's rounds in a group. */
class Cascade {
  posts = 0
  refused = 0
  stopped = false
  superseded = false
  constructor(readonly maxPosts: number) {}

  /** Take one post (one message entry) from the budget. */
  reserve(): boolean {
    if (this.stopped || this.posts >= this.maxPosts) {
      this.refused++
      return false
    }
    this.posts++
    return true
  }

  get exhausted(): boolean {
    return this.posts >= this.maxPosts
  }
}

interface ConversationRun {
  stop: AbortController
  cascades: Set<Cascade>
}

interface Participant {
  bot: Bot
  mustAnswer: boolean
}

const unique = <T>(items: T[]) => [...new Set(items)]
const isOwn = (e: Entry, botId: Id) => e.author.kind === 'bot' && e.author.botId === botId
const POLICIES: GroupTurnPolicy[] = ['open', 'mentions', 'router']

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback
}

/** Group settings with defaults filled in and values kept in sane bounds. */
export function normalizeGroupSettings(settings: Partial<GroupSettings> | undefined): GroupSettings {
  const s = { ...DEFAULT_GROUP_SETTINGS, ...settings }
  return {
    turnPolicy: POLICIES.includes(s.turnPolicy) ? s.turnPolicy : DEFAULT_GROUP_SETTINGS.turnPolicy,
    maxRounds: clamp(s.maxRounds, 1, 10, DEFAULT_GROUP_SETTINGS.maxRounds),
    maxBotPosts: clamp(s.maxBotPosts, 1, 50, DEFAULT_GROUP_SETTINGS.maxBotPosts),
    allowBotToBot: typeof s.allowBotToBot === 'boolean' ? s.allowBotToBot : DEFAULT_GROUP_SETTINGS.allowBotToBot,
    parallel: typeof s.parallel === 'boolean' ? s.parallel : DEFAULT_GROUP_SETTINGS.parallel
  }
}

/** Share runtime wiring with callers that supply every engine without loading the default engines. */
export function createRuntimeWithEngines(deps: RuntimeDeps, options: RuntimeOptions): Orchestrator {
  const { store, skills, tools, bus } = deps
  const runtime = new Orchestrator(deps, options)
  for (const tool of collabTools({ store, skills, tools, bus, runtime })) tools.register(tool)
  return runtime
}

export class Orchestrator implements Runtime, CollabRuntime {
  private readonly live: LiveStates
  private readonly queues = new SerialQueues()
  private readonly runs = new Map<Id, ConversationRun>()
  private readonly active = new Map<Id, ActiveTurn>()
  private readonly botStops = new Map<Id, AbortController>()
  private readonly background = new Set<Promise<unknown>>()
  private readonly delegations: ReturnType<typeof createDelegationRepo>
  private readonly briefs: ReturnType<typeof workBriefs>
  private readonly scheduledWakes = new Set<string>()
  private wakeTimer?: NodeJS.Timeout
  private readonly scheduledResults = new Set<string>()
  readonly assignments: BackgroundAssignments
  private readonly unsubscribe: () => void
  private readonly exchangeTimeoutMs: number
  private readonly now: () => Date
  private closed = false

  constructor(
    private readonly deps: RuntimeDeps,
    private readonly options: RuntimeOptions
  ) {
    this.live = new LiveStates(deps.bus)
    this.exchangeTimeoutMs = options.exchangeTimeoutMs ?? EXCHANGE_TIMEOUT_MS
    this.now = options.now ?? (() => new Date())
    this.briefs = workBriefs(deps.store.db)
    this.delegations = createDelegationRepo(deps.store.db, deps.store.entries)
    this.assignments = new BackgroundAssignments(this.delegations, deps.tools, deps.store, (entry) => this.emitEntry(entry))
    this.delegations.recover()
    this.recoverInterruptedTurns()
    for (const item of this.briefs.interrupted()) this.systemEvent(item.chat, `The app closed while fai was reviewing brief ${item.id}. Its returns are saved. Ask fai to continue reviewing them.`)
    queueMicrotask(() => this.wakeBriefs())
    queueMicrotask(() => this.recoverProjectResults())
    const updateWaiting = (event: { ctx: ToolContext; state: string }, activity: string) => {
      const turn = this.active.get(event.ctx.turnId)
      if (event.state === 'pending') this.emitConversationAndRoot(event.ctx.conversation.id)
      if (!turn) return
      if (event.state === 'pending') {
        if (turn.waiting++ === 0) turn.beforeWaiting = turn.recorder.currentPhase
        turn.recorder.phase('waiting', activity)
      } else if (--turn.waiting <= 0) {
        turn.waiting = 0
        turn.recorder.phase(turn.beforeWaiting?.phase ?? 'tool', turn.beforeWaiting?.activity)
      }
    }
    const stopApprovals = deps.approvals.subscribe(event => updateWaiting(event, 'Waiting for your approval'))
    const stopQuestions = deps.questions.subscribe(event => updateWaiting(event, 'Waiting for your answer'))
    this.unsubscribe = () => { stopApprovals(); stopQuestions() }
  }

  // -------------------------------------------------------------------------------------------
  // Runtime contract
  // -------------------------------------------------------------------------------------------

  async send(req: SendMessageRequest, onDirectTurnEnd?: (cancelled: boolean) => void): Promise<Entry> {
    if (this.closed) throw new Error('faibots is shutting down.')
    const { store } = this.deps
    const conversation = store.conversations.get(req.conversationId)
    if (!conversation) throw new Error('Conversation not found')
    if (conversation.kind === 'exchange') throw new Error('Conversations between bots are read-only.')
    if (req.clientNonce) {
      const existing = store.entries.findByNonce(conversation.id, req.clientNonce)
      if (existing) {
        if (existing.meta?.selectedResultEntryId && (existing.replyToId !== req.replyToId || existing.text !== req.text.trim()))
          throw new Error('This message ID already belongs to a different selected-result reply.')
        if (req.clientNonce.startsWith('project-result-') || existing.replyToId) this.dispatchProjectResult(existing)
        return existing
      }
    }
    const text = req.text.trim()
    if (!text && req.attachmentPaths.length === 0) throw new Error('Type a message or attach a file.')

    const members = this.membersOf(conversation)
    const team = reviewedTeam(store, conversation, req, this.now().getTime())
    const names = addressedMembers(req, members)
    if (team && conversation.kind === 'group' && (names.everyone || names.ids.some(id => id !== team.coordinator.botId))) {
      throw new Error('Send group mentions separately from specialist requests. Only the coordinator replies to a request.')
    }
    const selectedSkills = reviewSelections(this.deps, req.selectedSkills, conversation, team, names)
    const responder = team?.coordinator.botId ?? (conversation.kind === 'group' ? selectedSkills?.[0]?.botId : undefined)
    const mentions = responder ? { ids: [responder], everyone: false } : names
    // Keep ordinary addressed group turns, but a quoted, pasted or unresolved
    // name cannot cause a model to delegate outside the current conversation.
    const handoffLocked = !!team || !!selectedSkills || !!req.addressing?.responderId || !!req.addressing?.literal.length ||
      (AT_SIGN.test(req.text) && (!mentions.ids.length && !mentions.everyone || conversation.kind !== 'group'))
    // Never quietly redirect a paused recipient's message to someone else.
    const addressed = members.filter(b => conversation.kind === 'dm' || mentions.ids.includes(b.id))
    for (const bot of addressed) {
      const issue = availabilityIssue(bot)
      if (issue) throw new Error(issue)
    }
    if (!members.some(b => !botInactive(b))) throw new Error('Resume a member or add an available bot to send a message.')
    const replyOrigin = conversation.kind === 'dm' && req.replyToId && projectReplyOrigin(store, conversation.id, req.replyToId)
    if (replyOrigin && (team || selectedSkills)) throw new Error('Send specialist or skill requests separately from a linked project result.')
    const append = () => {
      const attachments = req.attachmentPaths.length ? this.deps.attachments.ingest(req.attachmentPaths) : []
      if (!text && !attachments.length) throw new Error('Type a message or attach a file.')
      return store.entries.append({
        conversationId: conversation.id,
        kind: 'message',
        author: { kind: 'user' },
        text,
        mentions: mentions.ids,
        mentionsEveryone: mentions.everyone,
        ...(req.replyToId && { replyToId: req.replyToId }),
        ...((replyOrigin || handoffLocked) && { meta: {
          ...(replyOrigin && { selectedResultEntryId: replyOrigin }),
          ...(handoffLocked && { handoffLocked: true }),
          ...((selectedSkills || team) && { requestOnly: true }),
          ...(selectedSkills && { selectedSkills: selectedSkills.map(({ botId, name, skillId }) => ({
            botId, name: this.deps.secrets.redact(name), skillId, handle: store.bots.get(botId)!.handle
          })) }),
          ...(team && { team: teamReceipt(store, team, this.deps.secrets.redact) })
        } }),
        attachments,
        isStreaming: false,
        ...(req.clientNonce && { clientNonce: req.clientNonce })
      })
    }
    if (replyOrigin) {
      const reply = queueProjectReply(store, this.deps, conversation.id, replyOrigin, append)
      this.dispatchProjectResult(reply)
      return reply
    }
    const entry = append()
    this.emitEntry(entry)

    if (conversation.kind === 'dm' || responder) {
      const botId = responder ?? conversation.botIds[0]
      if (botId) {
        const recipient = store.bots.get(botId)
        const personalWork = recipient?.isPrimary && recipient.name === MAIN_BOT_NAME
        const turn = this.scheduleTurn(conversation.id, botId, {
          trigger: 'user', mustAnswer: true, inGroup: conversation.kind === 'group',
          chain: [], team, selectedSkills, handoffLocked, triggerSeq: entry.seq,
          ...((personalWork || team || selectedSkills) && { userRequest: { id: entry.id, seq: entry.seq } })
        })
        if (onDirectTurnEnd) {
          // Stop applies even to queued turns and providers still draining a cancelled request.
          const stop = this.runFor(conversation.id).stop.signal
          const cancelled = () => onDirectTurnEnd(true)
          stop.addEventListener('abort', cancelled, { once: true })
          this.track(turn.finally(() => {
            stop.removeEventListener('abort', cancelled)
            if (!stop.aborted) onDirectTurnEnd(false)
          }))
        } else this.track(turn)
      }
    } else {
      this.track(this.runCascade(conversation.id, entry, handoffLocked))
    }
    return entry
  }

  cancelBrief(workId: Id): void {
    for (const task of this.briefs.assignments(workId)) this.assignments.abort(task.id)
    for (const turn of this.active.values()) {
      const work = this.briefs.rootForTurn(turn.root.turnId) ?? this.briefs.rootForTurn(turn.turnId)
      if (work?.id === workId) turn.abort.abort()
    }
  }

  stopBot(botId: Id): void {
    this.botStops.get(botId)?.abort()
    this.botStops.delete(botId)
  }

  stop(conversationId: Id): void {
    this.assignments.stopChat(conversationId)
    const run = this.runs.get(conversationId)
    if (!run) return
    for (const cascade of run.cascades) cascade.stopped = true
    run.stop.abort()
    // Turns scheduled after the stop get a fresh signal.
    run.stop = new AbortController()
  }

  reset(conversationId: Id): void {
    const { store, bus } = this.deps
    this.stop(conversationId)
    store.db.prepare('delete from turn_context_receipts where conversation_id=?').run(conversationId)
    store.entries.clear(conversationId)
    store.botContext.clearConversation(conversationId)
    const conversation = store.conversations.get(conversationId)
    if (conversation) bus.emit('conv:changed', { conversation })
  }

  streamingText(conversationId: Id, entryId: Id): string | undefined {
    for (const turn of this.active.values()) {
      if (turn.conversationId !== conversationId) continue
      const text = turn.recorder.streamingText(entryId)
      if (text !== undefined) return text
    }
  }

  liveStates() {
    return this.live.list()
  }

  createGroup(input: { title?: string; botIds: Id[]; settings?: Partial<GroupSettings> }): Conversation {
    const { store, bus } = this.deps
    const botIds = unique(input.botIds)
    if (botIds.length === 0) throw new Error('Pick at least one bot for the group.')
    if (botIds.length > MAX_GROUP_BOTS) throw new Error(`A group can have at most ${MAX_GROUP_BOTS} bots.`)
    const bots = botIds.map((id) => {
      const bot = store.bots.get(id)
      if (!bot) throw new Error('One of the bots no longer exists.')
      const issue = availabilityIssue(bot)
      if (issue) throw new Error(issue)
      return bot
    })
    const title = input.title?.trim() || bots.map((b) => b.name).join(', ')
    const conversation = store.conversations.create({
      kind: 'group',
      title,
      botIds,
      group: normalizeGroupSettings(input.settings)
    })
    bus.emit('conv:changed', { conversation })
    return conversation
  }

  openDm(botId: Id): Conversation {
    const { store, bus } = this.deps
    const bot = store.bots.get(botId)
    if (!bot) throw new Error('Bot not found')
    const existing = store.conversations.findDm(botId)
    if (existing) return existing
    const conversation = store.conversations.create({ kind: 'dm', title: bot.name, botIds: [botId] })
    bus.emit('conv:changed', { conversation })
    return conversation
  }

  async runAutomated(input: Parameters<Runtime['runAutomated']>[0]): Promise<AutomatedRunResult> {
    if (this.closed) throw new Error('faibots is shutting down.')
    const { store } = this.deps
    const text = input.text.trim()
    if (!text) throw new Error('A routine needs something to do.')
    const issue = availabilityIssue(store.bots.get(input.botId))
    if (issue) throw new Error(issue)
    const conversation = this.openDm(input.botId)
    // FaiBots, not the user, speaks here: the bot must not take a routine's words as yours.
    const entry = store.entries.append({
      conversationId: conversation.id,
      kind: 'message',
      author: { kind: 'system' },
      text,
      mentions: [input.botId],
      mentionsEveryone: false,
      attachments: [],
      isStreaming: false,
      ...(input.projectRun && { meta: { projectScoped: true } }),
      trigger: input.trigger
    })
    this.emitEntry(entry)

    const outcome = await this.scheduleTurn(conversation.id, input.botId, {
      trigger: 'routine',
      triggerEntryId: entry.id,
      expectedWorkspace: input.expectedWorkspace,
      mustAnswer: true,
      inGroup: false,
      chain: [],
      ...(input.projectRun && { projectRun: input.projectRun }),
      grantsCurrent: input.grantsCurrent,
      ...((input.projectRun || input.trigger.kind === 'mission' || input.trigger.kind === 'workflow') && { isolatedInputId: entry.id }),
      ...(input.manifestLite && { manifestLite: input.manifestLite }),
      readProjectNote: input.readProjectNote,
      ...(input.signal && { parentSignal: input.signal })
    })
    // Other queued turns can post to this DM after the trigger was appended.
    const reply = outcome.posts.filter((p) => p.kind === 'message').map((p) => p.text).join('\n\n').trim()
    const status: AutomatedRunResult['status'] =
      outcome.status === 'sent' ? 'done' : outcome.status === 'pass' ?
        (input.trigger.kind === 'workflow' ? 'skipped' : 'done') : outcome.status
    return {
      status,
      conversationId: conversation.id,
      entryId: entry.id,
      reply,
      ...(outcome.error && { error: outcome.error }),
      ...(outcome.turnId && { turnId: outcome.turnId })
    }
  }

  async shutdown(): Promise<void> {
    this.closed = true
    clearTimeout(this.wakeTimer)
    for (const id of this.runs.keys()) this.stop(id)
    const settled = Promise.allSettled([...this.background, this.queues.idle()])
    await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, SHUTDOWN_WAIT_MS).unref?.())])
    this.unsubscribe()
    this.live.clear()
  }

  /** Resolves when every scheduled turn and cascade has finished (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.background.size > 0) await Promise.allSettled([...this.background])
    await this.queues.idle()
  }

  // -------------------------------------------------------------------------------------------
  // Collab tools
  // -------------------------------------------------------------------------------------------

  jobHistory(bot: Bot, conversationId: Id, comparison?: JobComparison) {
    const { db, turns } = this.deps.store
    const running = db.prepare("select count(*) as n from delegations where child_id=? and state='assigned'").get(bot.id)
    const recent = db.prepare(`select d.updated_at-d.created_at as elapsed from delegations d join entries p on p.id=d.parent_entry_id
      where d.child_id=? and p.conversation_id=? and d.state='answered' order by d.updated_at desc limit 20`).all(bot.id,conversationId)
    const times = recent.map(row => Number(row.elapsed)).sort((a,b)=>a-b)
    const middle = Math.floor(times.length/2)
    const medianMs = times.length ? (times.length % 2 ? times[middle]! : (times[middle-1]!+times[middle]!)/2) : null
    const used = bot.dailyRunLimit > 0 ? turns.automaticRunsSince(bot.id,startOfLocalDay(this.now().getTime())) : 0
    const accepted = db.prepare(`select count(distinct w.id) as n from chief_work w join chief_work_turns t on t.work_id=w.id
      join assignment_admissions a on a.root_turn_id=t.turn_id join delegations d on d.id=a.assignment_id
      where w.conversation_id=? and w.state='accepted' and w.partial=0 and d.child_id=? and d.state='answered'`).get(conversationId,bot.id)
    return { running: Number(running?.n ?? 0), remaining: bot.dailyRunLimit > 0 ? Math.max(0,bot.dailyRunLimit-used) : null,
      medianMs, accepted: Number(accepted?.n ?? 0),
      ...(comparison && { comparable: comparableAssignments(db,bot.id,conversationId,comparison) }) }
  }

  markPassed(turnId: Id): 'passed' | 'no-turn' | 'must-answer' {
    const turn = this.active.get(turnId)
    if (!turn) return 'no-turn'
    if (turn.mustAnswer) return 'must-answer'
    turn.passed = true
    return 'passed'
  }

  private verifyRequestFiles(files: Entry['attachments']) {
    for (const file of files) {
      try {
        const bytes = this.deps.attachments.read(file, file.sizeBytes)
        if (file.sha256 && createHash('sha256').update(bytes).digest('hex') === file.sha256) continue
      } catch { /* Do not expose local paths in an error or to a model. */ }
      throw new CollabRefusal('A shared file changed or is unavailable. Review the request and attach it again.')
    }
  }

  async askBot(ctx: ToolContext, target: Bot, message: string, reason?: string, jobKind?: SpecialistJobKind): Promise<{ reply: string; exchange: Conversation }> {
    const { store, bus } = this.deps
    const from = ctx.bot
    const issue = availabilityIssue(store.bots.get(from.id)) ?? availabilityIssue(store.bots.get(target.id))
    if (issue) throw new CollabRefusal(issue)
    if (ctx.reviewedHandoff) this.verifyRequestFiles(ctx.reviewedHandoff.files)
    if (ctx.reviewedHandoff?.skills?.length) {
      try { checkSelections(this.deps, ctx.reviewedHandoff.skills) }
      catch (error) { throw new CollabRefusal(error instanceof Error ? error.message : 'Choose the skill again.') }
    }
    if (target.id === from.id) throw new CollabRefusal('You cannot send a message to yourself.')
    if (ctx.chain.includes(target.id)) {
      const names = [...ctx.chain, from.id].map((id) => store.bots.get(id)?.name ?? 'a bot').join(' → ')
      throw new CollabRefusal(
        `${target.name} is already waiting for an answer in this chain (${names}). Asking it would loop; answer with what you have.`
      )
    }
    if (ctx.chain.length >= MAX_CHAIN_DEPTH) {
      throw new CollabRefusal(`This request is already ${MAX_CHAIN_DEPTH} bots deep. Answer with what you have instead of asking another bot.`)
    }
    if (ctx.signal.aborted) throw new CollabRefusal('Cancelled.')

    // Each asked bot may ask others in turn, so without these limits one message could fan out
    // into hundreds of model turns.
    const asking = this.active.get(ctx.turnId)
    if (asking) {
      if (asking.asks >= MAX_ASKS_PER_TURN) {
        throw new CollabRefusal(`You already asked other bots ${MAX_ASKS_PER_TURN} times in this turn. Answer with what you have.`)
      }
    }
    // Bridge call IDs are independent of the engine's card IDs. Never bind a durable return
    // to an unrelated running card merely because it was the last one shown for this tool.
    const candidate = asking?.recorder.findToolEntry(ctx.callId, ['send_to_agent', 'assign_to_agent'])
    const card = candidate?.toolCall?.callId === ctx.callId ? candidate : undefined
    const id = ctx.actionId ?? nativeActionId(ctx)
    const detached = this.assignments.isDetached(id)
    const inherited = asking?.root ?? { turnId: ctx.turnId, conversationId: ctx.conversation.id }
    const work = this.briefs.rootForTurn(inherited.turnId) ?? this.briefs.rootForTurn(ctx.turnId)
    if (this.briefs.superseded(ctx.turnId)) throw new CollabRefusal('The owner updated this job. Wait for its new instruction before assigning further work.')
    if (work && work.state !== 'active' && !(work.state === 'waiting' && inherited.parentAssignmentId)) throw new CollabRefusal('This brief is closed or waiting. New work cannot be assigned.')
    const assignmentLimit = work?.assignmentLimit ?? MAX_ASKS_PER_CHAIN
    const root = work ? { ...inherited, turnId: work.rootTurnId } : inherited
    const protectedWork = !!(ctx.projectResultTrigger || asking?.projectScoped)
    // Keep the original idempotency format, including older classified project jobs.
    const identityKind = ctx.projectResultTrigger ? undefined : jobKind
    const classification = protectedWork ? undefined : identityKind
    const messageHash = createHash('sha256').update(message.trim()).digest('hex')
    const inputHash = identityKind ? `${identityKind}:${messageHash}` : messageHash
    const assignment = this.delegations.assign({ id, callerId: from.id, childId: target.id, parentId: ctx.conversation.id, inputHash }, () => {
      if (!this.delegations.reserve(id, root, assignmentLimit)) {
        const reason = work
          ? `The specialist assignment limit for this job is ${assignmentLimit}. The budget is used or this assignment was already admitted.`
          : `Bots already asked each other ${assignmentLimit} times for this request, or this assignment was already admitted.`
        throw new CollabRefusal(reason + ' Answer with what you have.')
      }
      if (detached && this.delegations.list(from.id, ctx.conversation.id, true).length >= MAX_ASKS_PER_TURN) {
        throw new CollabRefusal(`This chat already has ${MAX_ASKS_PER_TURN} background assignments running.`)
      }
      const parent = card ?? store.entries.append({
        conversationId: ctx.conversation.id, kind: 'event', author: { kind: 'system' },
        text: detached ? `Assigned ${target.name} background work (${id}).` : `Messaging ${target.name}`,
        ...(reason && !protectedWork && { meta: { selectionReason: this.deps.secrets.redact(reason) } }),
        ...(detached && { clientNonce: backgroundAnchor(id) }), mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false
      })
      if (detached && (parent.kind !== 'event' || parent.author.kind !== 'system')) throw new CollabRefusal('The assignment anchor is already in use.')
      const origin = { conversationId: ctx.conversation.id, entryId: parent.id, fromBotId: from.id }
      const found = store.conversations.findExchange(from.id, target.id)
      const exchange = found ??
        store.conversations.create({ kind: 'exchange', title: `${from.name} ↔ ${target.name}`, botIds: [from.id, target.id], origin })
      const question = store.entries.append({
        conversationId: exchange.id, kind: 'message', author: { kind: 'bot', botId: from.id },
        meta: {turnId:ctx.turnId,...(protectedWork && {projectScoped:true}),...(classification && {jobKind:classification})},
        text: this.deps.secrets.redact(message.trim()), mentions: [target.id], mentionsEveryone: false,
        attachments: ctx.reviewedHandoff?.files ?? [], isStreaming: false
      })
      if (classification) {
        const current = store.bots.get(target.id)
        let route
        try { if (current) route = this.deps.providers.resolve(current.model) } catch { /* Unavailable providers have no comparable route. */ }
        const criteria = route && comparableRoute(route.provider, route.modelId, route.effort, route.speed)
        if (criteria) {
          const { count, medianMs, metered, medianTokens } = comparableAssignments(store.db, target.id, ctx.conversation.id, { ...criteria, kind: classification })
          // Keep the source chat's statistics on its own anchor. The pair room is reused across unrelated chats.
          store.entries.update(parent.id, { meta: { ...parent.meta, selectionComparison: {
            questionId: question.id, kind: classification, count, medianMs, metered, medianTokens
          } } })
        }
      }
      return { parent, question }
    })
    if (assignment.existing) {
      const work = assignment.existing
      if (work.state === 'answered' && work.receipt) {
        return { reply: work.receipt.text, exchange: store.conversations.get(work.exchangeId)! }
      }
      throw new CollabError(work.receipt?.text ?? 'The delegated task is already running.', work.receipt?.partial, work.exchangeId)
    }
    const { lease, parent, question } = assignment
    if (asking) asking.asks++
    const exchange = store.conversations.get(question.conversationId)!
    bus.emit('conv:changed', { conversation: exchange })
    if (card) asking?.recorder.annotateTool(card.id, { title: `Messaging ${target.name}`, exchangeConversationId: exchange.id })
    else this.emitEntry(parent)
    this.emitEntry(question)
    this.assignments.admitted(lease, exchange.id)

    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), this.exchangeTimeoutMs)
    let failure: 'failed' | 'reconciliation_required' = 'reconciliation_required'
    let reply: string
    let lateReply: string | undefined
    try {
      const outcome = await this.scheduleTurn(exchange.id, target.id, {
        trigger: 'agent',
        interactive: ctx.interactive,
        mustAnswer: true,
        inGroup: false,
        ...(asking?.projectRun && { projectRun: asking.projectRun }),
        // One exchange transcript can contain requests from different private
        // chats and groups. Only this brief belongs in the specialist's input.
        isolatedInputId: question.id,
        inheritedSource: ctx.selectedResultAvailable,
        grantsCurrent: ctx.grantsCurrent,
        handoffLocked: !!ctx.reviewedHandoff,
        selectedSkills: ctx.reviewedHandoff?.skills,
        assignment: { lease, questionId: question.id, questionSeq: question.seq, revision: recipientRevision(store, target),
          origin: { conversationId: ctx.conversation.id, entryId: parent.id, fromBotId: from.id } },
        chain: [...ctx.chain, from.id],
        parentSignal: AbortSignal.any([ctx.signal, timeout.signal]),
        root: { ...root, parentAssignmentId: id }
      })
      lateReply = outcome.lateReply
      reply = truncateText(this.deps.secrets.redact(outcome.posts.map((p) => p.text).join('\n\n').trim()), MAX_RESULT_CHARS)
      const partial = reply || undefined
      if (ctx.signal.aborted) throw new CollabError('Cancelled.', partial, exchange.id)
      if (timeout.signal.aborted) {
        const ms = this.exchangeTimeoutMs
        const limit = ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.max(1, Math.round(ms / 1000))} seconds`
        throw new CollabError(`${target.name} did not answer within ${limit}.`, partial, exchange.id)
      }
      if (outcome.status !== 'cancelled' && !outcome.needsReconciliation) failure = 'failed'
      const failed = Boolean(outcome.error) || outcome.status === 'error' || outcome.status === 'cancelled' || outcome.status === 'limited'
      if (failed) {
        const reason = outcome.error ?? `its turn ended as ${outcome.status}`
        if (outcome.skillRefused && !partial) throw new CollabRefusal(`${target.name} could not answer: ${reason}`, exchange.id)
        throw new CollabError(`${target.name} could not answer: ${reason}`, partial, exchange.id)
      }
      if (!reply) throw new CollabError(`${target.name} did not reply.`, undefined, exchange.id)
    } catch (error) {
      const text = this.deps.secrets.redact(error instanceof Error ? error.message : String(error))
      const partial = error instanceof CollabError && error.partial ? this.deps.secrets.redact(error.partial) : undefined
      const work = this.delegations.get(id)
      if (work?.state === 'reconciliation_required') {
        if (lateReply) this.delegations.retainLate(lease, lateReply)
        throw new CollabError(work.receipt?.text ?? text, partial, exchange.id)
      }
      const resultEntry = this.delegations.finish(lease, failure, { text, ...(partial && { partial }) })
      if (lateReply) this.delegations.retainLate(lease, lateReply)
      if (resultEntry) this.emitEntry(resultEntry)
      this.wakeBriefs()
      if (!card) this.emitEntry(store.entries.get(parent.id)!)
      throw error
    } finally {
      clearTimeout(timer)
    }
    if (this.delegations.get(id)?.state === 'reconciliation_required') {
      this.delegations.retainLate(lease, reply)
      throw new CollabError('The delegation was already closed. Its late reply remains a separate observation.', undefined, exchange.id)
    }
    const resultEntry = this.delegations.finish(lease, 'answered', { text: reply, responder: this.deps.secrets.redact(`${target.name} (@${target.handle})`) })
    if (resultEntry) this.emitEntry(resultEntry)
    this.wakeBriefs()
    if (!card) this.emitEntry(store.entries.get(parent.id)!)
    return { reply, exchange }
  }

  // -------------------------------------------------------------------------------------------
  // Rounds
  // -------------------------------------------------------------------------------------------

  private async runCascade(conversationId: Id, trigger: Entry, handoffLocked: boolean): Promise<void> {
    const run = this.runFor(conversationId)
    // A new user message replaces older cascades: they finish their round and stop.
    for (const older of run.cascades) older.superseded = true
    const first = this.deps.store.conversations.get(conversationId)
    if (!first) return
    // Capture eligibility before the router or a serial participant can yield.
    // A resume permits the next request, never this one again.
    const admitted = new Map(this.membersOf(first).filter(b => !botInactive(b)).map(b => [b.id, this.botSignal(b.id)]))
    const settings = normalizeGroupSettings(first.group)
    const cascade = new Cascade(settings.maxBotPosts)
    run.cascades.add(cascade)
    const stopSignal = run.stop.signal
    try {
      let offered: Entry[] = [trigger]
      for (let round = 1; round <= settings.maxRounds; round++) {
        if (stopSignal.aborted || cascade.stopped) return
        const conversation = this.deps.store.conversations.get(conversationId)
        if (!conversation) return
        const members = this.membersOf(conversation).filter(b => admitted.get(b.id)?.aborted === false && !botInactive(b))
        const participants =
          round === 1
            ? await this.firstRound(members, trigger, settings.turnPolicy, stopSignal)
            : this.followUpRound(members, offered, settings.turnPolicy)
        if (participants.length === 0 || stopSignal.aborted) return

        const isWindingDown = round > 1 && round === settings.maxRounds
        const turn = (p: Participant) =>
          this.scheduleTurn(conversationId, p.bot.id, {
            trigger: round === 1 ? 'user' : 'group',
            mustAnswer: p.mustAnswer,
            isWindingDown,
            inGroup: true,
            chain: [],
            parentSignal: admitted.get(p.bot.id),
            triggerSeq: trigger.seq,
            handoffLocked,
            cascade
          })
        const outcomes: TurnOutcome[] = []
        if (settings.parallel) {
          outcomes.push(...(await Promise.all(participants.map(turn))))
        } else {
          for (const p of participants) {
            if (stopSignal.aborted || cascade.stopped) break
            outcomes.push(await turn(p))
          }
        }
        if (stopSignal.aborted || cascade.stopped) return
        const posts = outcomes.flatMap((o) => o.posts)

        if (cascade.refused > 0) {
          this.systemEvent(conversationId, `Reached the limit of ${settings.maxBotPosts} bot replies for one message.`)
          return
        }
        const passed = outcomes.some((o) => o.status === 'pass') && outcomes.every((o) => o.status === 'pass' || o.status === 'skipped')
        if (round === 1 && posts.length === 0 && passed && participants.every((p) => !p.mustAnswer)) {
          this.systemEvent(conversationId, 'No one had anything to add. @mention a bot to ask it directly.')
        }
        if (handoffLocked || posts.length === 0 || !settings.allowBotToBot || cascade.superseded || cascade.exhausted) return
        offered = posts
      }
    } finally {
      run.cascades.delete(cascade)
    }
  }

  private async firstRound(members: Bot[], trigger: Entry, policy: GroupTurnPolicy, signal: AbortSignal): Promise<Participant[]> {
    if (members.length === 0) return []
    if (trigger.mentionsEveryone) return members.map((bot) => ({ bot, mustAnswer: true }))
    const mentioned = members.filter((b) => trigger.mentions.includes(b.id))
    if (mentioned.length > 0) return mentioned.map((bot) => ({ bot, mustAnswer: true }))
    if (trigger.mentions.length > 0) return []
    if (policy === 'mentions') {
      const primary = members.find((b) => b.isPrimary) ?? members[0]!
      return [{ bot: primary, mustAnswer: true }]
    }
    if (policy === 'router') {
      const picked = await this.route(members, trigger.text, signal)
      if (picked) return members.filter((b) => picked.includes(b.id)).map((bot) => ({ bot, mustAnswer: true }))
      if (!signal.aborted) this.systemEvent(trigger.conversationId,
        'Automatic routing is unavailable. No bots were asked to reply. @mention a bot, choose Mentions only or Everyone reads in group settings, or configure a direct default model in Models & providers.')
      return []
    }
    return members.map((bot) => ({ bot, mustAnswer: false }))
  }

  /** Round k+1: the other members get the new posts; mentioned ones must answer. */
  private followUpRound(members: Bot[], offered: Entry[], policy: GroupTurnPolicy): Participant[] {
    const out: Participant[] = []
    for (const bot of members) {
      const fromOthers = offered.filter((p) => !isOwn(p, bot.id))
      if (fromOthers.length === 0) continue
      const mentioned = fromOthers.some((p) => p.mentionsEveryone || p.mentions.includes(bot.id))
      if (mentioned) out.push({ bot, mustAnswer: true })
      else if (policy === 'open') out.push({ bot, mustAnswer: false })
    }
    return out
  }

  /** Router policy: settings.defaultModel picks who answers. Undefined leaves the choice to the user. */
  private async route(members: Bot[], text: string, signal: AbortSignal): Promise<Id[] | undefined> {
    const { store, providers } = this.deps
    const settings = store.settings.get()
    if (!settings.defaultModel) return undefined
    try {
      const route = providers.resolve(settings.defaultModel)
      if (route.engine !== 'native') return undefined
      return await routeMessage({
        adapter: providers.adapterFor(route.provider),
        modelId: route.modelId,
        members,
        text,
        signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)])
      })
    } catch (err) {
      if (!signal.aborted) console.warn('[runtime] router unavailable:', err instanceof Error ? err.message : String(err))
      return undefined
    }
  }

  // -------------------------------------------------------------------------------------------
  // Turns
  // -------------------------------------------------------------------------------------------

  private wakeBriefs(): void {
    if (this.closed) return
    for (const wake of this.briefs.ready(this.deps.store.entries)) {
      if (this.scheduledWakes.has(wake.entryId)) continue
      const chat = this.deps.store.conversations.get(wake.chat)
      const bot = chat?.kind === 'dm' && this.deps.store.bots.get(chat.botIds[0]!)
      if (!bot || !bot.isPrimary) continue
      const entry = this.deps.store.entries.get(wake.entryId)
      if (!entry) continue
      this.scheduledWakes.add(wake.entryId)
      this.emitEntry(entry)
      this.deps.bus.emit('work:changed', { conversationId: wake.chat })
      this.track(this.scheduleTurn(wake.chat,bot.id,{trigger:'agent',mustAnswer:true,inGroup:false,chain:[],wake}).then(outcome => {
        this.briefs.finishWake(wake.id,wake.revision,outcome.status === 'sent' || outcome.status === 'pass')
      }).finally(() => this.scheduledWakes.delete(wake.entryId)))
    }
    clearTimeout(this.wakeTimer)
    const now = Date.now()
    const next = this.briefs.nextCheckAt(now)
    if (next !== undefined) this.wakeTimer = setTimeout(() => this.wakeBriefs(),Math.max(1,Math.min(next-now,2_147_483_647))).unref()
  }

  private recoverProjectResults(): void {
    if (this.closed) return
    const { store } = this.deps
    // Repair legacy chat pointers and request states using their persisted request and turn links.
    store.db.exec(`update entries set meta=json_set(coalesce(meta,'{}'),'$.selectedResultEntryId',id)
      where id in (select entry_id from project_result_requests) and json_extract(meta,'$.selectedResultEntryId') is null;
      update project_result_requests set state='interrupted' where state='finished' and
        (turn_id is null or exists(select 1 from turns where turns.id=project_result_requests.turn_id and turns.status<>'sent'))`)
    for (const row of store.db.prepare("select * from project_result_requests where state='started'").all()) {
      const finished = store.db.prepare("select 1 from turns where id=? and status='sent'").get(row.turn_id!)
      store.db.prepare('update project_result_requests set state=? where id=?').run(finished ? 'finished':'interrupted',row.id!)
      if (!finished) this.systemEvent(String(row.conversation_id), 'The app closed while fai was answering a selected project result. Review any existing reply. You can ask again from the project.')
    }
    for (const row of store.db.prepare("select entry_id from project_result_requests where state='queued' order by rowid").all()) {
      const entry = store.entries.get(String(row.entry_id))
      if (entry) this.dispatchProjectResult(entry)
    }
  }

  private dispatchProjectResult(entry: Entry): void {
    const { store } = this.deps
    if (this.closed || this.scheduledResults.has(entry.id)) return
    const row = store.db.prepare("select owner_id from project_result_requests where entry_id=? and conversation_id=? and state='queued'").get(entry.id,entry.conversationId)
    if (!row) return
    this.scheduledResults.add(entry.id)
    this.emitEntry(entry)
    this.track(this.scheduleTurn(entry.conversationId, String(row.owner_id), {trigger:'user',mustAnswer:true,inGroup:false,chain:[],
      handoffLocked: entry.meta?.handoffLocked || AT_SIGN.test(entry.text),
      userRequest:{id:entry.id,seq:entry.seq}}).then((outcome) => {
      if (this.closed) return
      const answered = outcome.status === 'sent'
      const changed = store.db.prepare("update project_result_requests set state=? where entry_id=? and state in ('queued','started')")
        .run(answered ? 'finished' : 'interrupted', entry.id)
      if (changed.changes && !answered && outcome.status !== 'error')
        this.systemEvent(entry.conversationId, 'This selected project request ended without a completed reply. You can ask again from the project.')
    }).finally(() => this.scheduledResults.delete(entry.id)))
  }

  private botSignal(botId: Id): AbortSignal {
    const stopBot = this.botStops.get(botId) ?? new AbortController()
    this.botStops.set(botId, stopBot)
    return stopBot.signal
  }

  private scheduleTurn(conversationId: Id, botId: Id, req: TurnRequest): Promise<TurnOutcome> {
    // Captured now, so a Stop also cancels turns still waiting in the queue.
    const stopSignal = AbortSignal.any([this.runFor(conversationId).stop.signal, this.botSignal(botId)])
    return this.queues.run(`${conversationId}\u0000${botId}`, async () => {
      if (stopSignal.aborted || req.parentSignal?.aborted || this.closed) return { status: 'cancelled', posts: [] }
      return this.runTurn(conversationId, botId, req, stopSignal)
    })
  }

  private async runTurn(conversationId: Id, botId: Id, req: TurnRequest, stopSignal: AbortSignal): Promise<TurnOutcome> {
    const { store, bus, providers, tools, secrets } = this.deps
    const conversation = req.assignment ? store.conversations.update(conversationId, { origin: req.assignment.origin }) : store.conversations.get(conversationId)
    const bot = store.bots.get(botId)
    if (!conversation || !bot || !conversation.botIds.includes(botId)) return { status: 'skipped', posts: [] }
    if (botInactive(bot)) return { status: 'error', posts: [], error: availabilityIssue(bot) }

    const context = store.botContext.get(conversationId, botId)
    // An assignment can only consume its own question. A second one may already be queued in this exchange.
    const wakeEntry = req.wake ? store.entries.get(req.wake.entryId) : undefined
    const triggerEntry = wakeEntry ?? (req.userRequest && store.entries.get(req.userRequest.id))
    const resultOrigin = triggerEntry && projectResultOrigin(store,conversationId,triggerEntry,req.wake)
    const selectedResultTrigger = resultOrigin ? triggerEntry : undefined
    if (selectedResultTrigger && selectedResultTrigger.meta?.selectedResultEntryId !== resultOrigin)
      store.entries.update(selectedResultTrigger.id,{meta:{...selectedResultTrigger.meta,selectedResultEntryId:resultOrigin}})
    const isolatedTrigger = selectedResultTrigger ?? (req.isolatedInputId ? store.entries.get(req.isolatedInputId) : undefined)
    if (req.isolatedInputId && isolatedTrigger?.conversationId !== conversationId) return { status: 'skipped', posts: [] }
    const projectScoped = req.assignment ? !!isolatedTrigger?.meta?.projectScoped :
      !!isolatedTrigger && isolatedTrigger.trigger?.kind !== 'workflow'
    const recipientChanged = () => {
      if (!req.assignment) return false
      const current = store.bots.get(botId)
      return !current || recipientRevision(store, current) !== req.assignment.revision ||
        (req.grantsCurrent && !req.grantsCurrent())
    }
    if (recipientChanged()) return { status: 'error', posts: [], error: 'The recipient or model changed while queued. Review before trying again.' }
    const pending = isolatedTrigger || wakeEntry ? [] : store.entries.since(conversationId, context.lastSeenSeq)
    const boundary = req.triggerSeq === undefined ? undefined : pending.find(e => e.seq > req.triggerSeq! &&
      e.author.kind === 'user' && e.kind === 'message' && (req.inGroup || req.handoffLocked || e.meta?.handoffLocked))
    const upToSeq = isolatedTrigger?.seq ?? req.userRequest?.seq ?? wakeEntry?.seq ?? req.assignment?.questionSeq ??
      (boundary ? boundary.seq - 1 : pending.at(-1)?.seq ?? context.lastSeenSeq)
    const currentRequestId = req.selectedSkills?.length || req.team ? req.userRequest?.id : undefined
    const unseen = isolatedTrigger ? [isolatedTrigger] : wakeEntry ? [wakeEntry] : pending.filter((e) =>
      e.seq <= upToSeq && e.kind === 'message' && inOrdinaryPrompt(e, currentRequestId) && !isOwn(e, botId))
    const handoffLocked = req.handoffLocked || unseen.some(e => e.meta?.handoffLocked)
    // Nothing new (an earlier queued turn already answered it): no model call.
    if (unseen.length === 0 && !req.team) return { status: 'skipped', posts: [] }

    let route: ReturnType<RuntimeProviders['resolve']> | undefined
    let routeError: string | undefined
    try {
      const selected = providers.resolve(bot.model)
      if (bot.model.speed !== undefined || bot.model.preferencesVersion === 1) {
        await checkModelPreferences(bot.model, selected.provider, id => providers.models(id, { background: true }), 'turn')
      }
      route = selected
    } catch (err) {
      routeError = err instanceof Error ? err.message : String(err)
    }

    const abort = new AbortController()
    const signal = AbortSignal.any([stopSignal, abort.signal, ...(req.parentSignal ? [req.parentSignal] : [])])
    const members = this.membersOf(conversation)
    const turnId = randomUUID()
    if (selectedResultTrigger?.id === resultOrigin && resultOrigin) {
      const claimed = store.db.prepare("update project_result_requests set state='started',turn_id=? where entry_id=? and state='queued'").run(turnId,resultOrigin)
      if (!claimed.changes) return {status:'skipped',posts:[]}
    }
    let cancelAfterReview: string[] = []
    if (req.wake) {
      const claimed = this.briefs.claimWake(req.wake.id,req.wake.revision,turnId)
      if (!claimed) return { status:'skipped',posts:[] }
      cancelAfterReview = claimed.cancel
    }
    let resultWithdrawn = false
    const selectedResultAvailable: (() => boolean) | undefined = resultOrigin ? () => {
      if (resultWithdrawn) return false
      if (projectResultForEntry(store, this.deps.dataDir, this.deps.attachments, conversationId, resultOrigin)?.status === 'available') return true
      resultWithdrawn = true
      recorder.withdrawSelectedResult()
      return false
    } : req.inheritedSource
    let lateBuffer = ''
    const childRoute = req.assignment && route && comparableRoute(route.provider, route.modelId, route.effort, route.speed)
    const recorder: TurnRecorder = new TurnRecorder(
      { store, bus, live: this.live, redact: (s) => secrets.redact(s) },
      {
        turnId,
        bot,
        conversation,
        members,
        ...(req.userRequest && { replyToId: req.userRequest.id }),
        ...(req.assignment && { replyToId: req.assignment.questionId }),
        ...(wakeEntry && { replyToId: wakeEntry.id }),
        signal,
        selectedResultAvailable,
        ...(req.assignment && { onLateText: (delta: string) => {
          if (lateBuffer.length < 8192) lateBuffer += delta.slice(0, 8192 - lateBuffer.length)
        } }),
        meta: { ...(route && {providerId:route.provider.id,modelId:route.modelId}), ...(childRoute && {comparisonRoute:childRoute.routeKey}),
          ...(isolatedTrigger && { isolatedRun: true }),
          ...(projectScoped && {projectScoped:true}), ...(selectedResultTrigger && {selectedResultEntryId:resultOrigin}) },
        ...(req.cascade && { reservePost: () => req.cascade!.reserve(), onRefused: () => abort.abort() })
      }
    )
    const active: ActiveTurn = {
      turnId, bot, conversationId, recorder, abort, mustAnswer: req.mustAnswer, passed: false, waiting: 0,
      ...(req.projectRun && { projectRun: req.projectRun }),
      ...(projectScoped && { projectScoped: true }),
      asks: 0, root: req.root ?? { turnId, conversationId }, unresolvedActions: new Set()
    }

    if (!route) {
      // In an open group round a bot without a model just sits out; asked directly, it says why.
      // Its messages stay unseen, so it catches up once it has a model.
      if (req.mustAnswer) {
        recorder.event(`${bot.name} could not answer: ${routeError}`)
        if (selectedResultAvailable) recorder.finish(false, true)
      }
      return { status: req.mustAnswer ? 'error' : 'skipped', posts: [], ...(routeError && { error: routeError }) }
    }
    if (signal.aborted) return { status: 'cancelled', posts: [] }
    const startedAt = this.now().getTime()
    if ((req.trigger === 'agent' || req.trigger === 'routine') &&
      !store.turns.reserveAutomatic({ id: turnId, botId, startedAt, rootTurnId: req.root?.turnId ?? turnId })) {
      const limit = store.bots.get(botId)?.dailyRunLimit ?? bot.dailyRunLimit
      const limited = `${bot.name} reached its daily limit of ${limit} automatic run${limit === 1 ? '' : 's'}. Raise it in ${bot.name}'s Profile, or wait until tomorrow.`
      if (req.trigger === 'routine') this.systemEvent(conversationId, limited)
      return { status: 'limited', posts: [], error: limited }
    }
    // A private skill body must never enter a resumable external session. Also
    // drop the previous binding so the next turn replays the visible answer.
    const freshSession = req.selectedSkills?.some(pick => pick.botId === botId)
    const turnContext = freshSession ? { ...context, engineSessionId: undefined, engineBinding: undefined,
      systemHash: undefined, codexUsageBaseline: undefined } : context
    if (!isolatedTrigger) store.botContext.set({ ...turnContext, lastSeenSeq: Math.max(context.lastSeenSeq,upToSeq) })

    this.active.set(turnId, active)
    recorder.phase('reading')
    let readingRequiredSkill = false
    let error: string | undefined
    try {
      const engine = this.options.engines[route.engine]
      const settings = store.settings.get()
      const { path: workspaceDir, current: workspaceCurrent, canonical } = pinBotWorkspace(store, bot.id, settings)
      if (req.expectedWorkspace !== undefined && req.expectedWorkspace !== canonical) throw new Error(WORKSPACE_CHANGED)
      const excluded: Record<'scope' | 'permission', string[]> = { scope: [], permission: [] }
      const projectResultTrigger = selectedResultTrigger && {entryId:selectedResultTrigger.id, ...(req.wake && {wake:req.wake})}
      const interactive = req.interactive ?? (req.trigger === 'user' || req.trigger === 'group')
      const turnTools = await tools.forTurn({ bot, conversation, inGroup: req.inGroup, projectResultTrigger, interactive,
        handoffLocked }, (name, reason) => excluded[reason].push(name))
      const mcpTools = new Map<string, ConnectorRef>()
      for (const t of turnTools) if (t.serverId && t.remoteName) mcpTools.set(t.name, {
        serverId: t.serverId, remoteName: t.remoteName, destinationRevision: t.destinationRevision, contractRevision: t.contractRevision
      })
      const userEntry = [...unseen].reverse().find((entry) => entry.author.kind === 'user')
      const toolContext: Omit<ToolContext, 'callId'> = {
        interactive,
        ...(req.inGroup && { addressedText: unseen.map(e => e.text).filter(t => AT_SIGN.test(t)).join('\n') }),
        projectScoped,
        ...(userEntry && { userEntryId: userEntry.id }),
        projectResultTrigger,
        selectedResultAvailable,
        grantsCurrent: req.grantsCurrent,
        handoffLocked,
        bot,
        conversation,
        turnId,
        signal,
        chain: req.chain,
        inGroup: req.inGroup,
        workspaceDir,
        workspaceCurrent,
        readProjectNote: req.readProjectNote,
        publishHtmlPreview: source => recorder.htmlPreview(source),
        mcpTools,
        admittedTools: new Set(turnTools.map((tool) => tool.name))
      }
      const others = members.filter((b) => b.id !== bot.id && !botInactive(b))
      const lastAsker = [...unseen].reverse().find((e) => e.author.kind === 'bot')
      const asker = lastAsker?.author.kind === 'bot' ? store.bots.get(lastAsker.author.botId) : undefined
      // Instructions and tool descriptions are themselves provider input.
      // Only include connections with an admitted tool. Recheck after any
      // slow approvals, specialist work or engine setup, without reconnecting.
      const connections = turnTools.filter(tool => tool.source === 'mcp')
      const connectionInput = () => {
        if (!connections.length) return ''
        const current = store.bots.get(botId)
        const permissions = store.settings.get()
        if (!current || botInactive(current) || connections.some(tool =>
          !tool.serverId || (current.mcpServerIds !== 'all' && !current.mcpServerIds.includes(tool.serverId)) ||
          resolveToolAccess(permissions, current, tool.name, tool.defaultPermission).mode === 'never'))
          throw new Error('Connector access changed. Check the bot’s connections before trying again.')
        return this.deps.mcp.instructionsForBot(current, connections)
      }
      const instructions = connectionInput()
      const verifyConnections = () => {
        if (instructions !== connectionInput())
          throw new Error('Connector instructions changed. Review them before trying again.')
      }
      const userName = nameForModels(store.settings.get())
      const system = buildSystemPrompt({
        bot,
        conversation,
        others,
        ...(asker && { asker }),
        userName,
        memoryBlock: this.deps.memory.promptBlock(bot.id),
        skillsBlock: this.deps.skills.promptBlock(bot.id),
        mcpInstructions: instructions,
        now: this.now(),
        platform: process.platform,
        engine: route.engine,
        ...(req.manifestLite && { manifestLite: req.manifestLite })
      })
      if (req.assignment) {
        const systemHash = createHash('sha256').update(JSON.stringify([system.stable, system.volatile])).digest('hex')
        this.delegations.pin(req.assignment.lease, route.engine, systemHash)
      }
      const labels = new Map(turnTools.map((t) => [t.name, t.activityLabel]))
      // The app may have closed or waited in the queue after the owner clicked. Recheck before
      // the configured provider sees even the new instruction, which can itself quote the source.
      if ((req.inheritedSource && !req.inheritedSource()) || selectedResultTrigger && resultOrigin &&
        (projectResultOrigin(store, conversationId, selectedResultTrigger, req.wake) !== resultOrigin ||
          !selectedResultAvailable?.())) {
        recorder.event(SELECTED_RESULT_WITHHELD)
        return { status: 'skipped', posts: [] }
      }
      if (cancelAfterReview.length) {
        const cancel = turnTools.find(tool=>tool.name==='cancel_assignment')
        const permission = resolveToolAccess(store.settings.get(), store.bots.get(bot.id) ?? bot, 'cancel_assignment', cancel?.defaultPermission ?? 'ask').mode
        if (cancel && permission==='always' && !signal.aborted) {
          for (const id of cancelAfterReview) this.assignments.abort(id)
        } else recorder.event('Cancellation permission changed. Check the remaining assignments before continuing.')
      }
      if (signal.aborted) throw new Error('Cancelled.')
      const issue = availabilityIssue(store.bots.get(botId))
      if (issue) throw new Error(issue)
      if (recipientChanged()) throw new Error('The recipient or model changed before starting. Review before trying again.')
      if (req.assignment && req.handoffLocked && isolatedTrigger) this.verifyRequestFiles(isolatedTrigger.attachments)
      const picks = req.selectedSkills?.filter(item => item.botId === botId)
      readingRequiredSkill = !!req.assignment && !!picks?.length
      if (req.selectedSkills?.length) {
        checkSelections(this.deps, req.selectedSkills)
        if (!req.team && picks?.length !== req.selectedSkills.length)
          throw new Error('Choose the skill for the bot that will answer.')
      }
      if (req.team && (!triggerEntry || triggerEntry.conversationId !== conversationId ||
          triggerEntry.author.kind !== 'user' || currentRecipient(store, req.team.coordinator).id !== botId))
        throw new Error('Review this request in its original chat.')
      if (picks?.length && !turnTools.some(tool => tool.name === 'skill'))
        throw new Error('Skill access is unavailable for this bot. Check Tools and permissions.')
      const supplied = picks?.length ? await supplySkills(this.deps, picks, toolContext, (selectedSkill, id) =>
        this.runTool(recorder, { ...toolContext, selectedSkill }, turnTools,
          { name: 'skill', id, input: { name: selectedSkill.choice.name } }), secrets.redact) : undefined
      let teamNote = ''
      if (req.team && triggerEntry) {
        const current = coordinatorGuard(store, bot, conversation)
        const skillGrant = toolContext.grantsCurrent
        toolContext.grantsCurrent = () => current() && (!skillGrant || skillGrant())
        // Never pass these host-only overrides to the provider’s own tool calls.
        teamNote = await requestHelp(req.team, triggerEntry, toolContext, (name, id, input, reviewedHandoff) => {
          if (!current()) throw new Error('The coordinator or group changed. Check completed requests before trying again.')
          supplied?.verify()
          const skills = req.selectedSkills?.filter(item => item.botId === reviewedHandoff.recipient.botId)
          if (skills?.length) {
            checkSelections(this.deps, skills)
            reviewedHandoff.skills = skills
          }
          return this.runTool(recorder, { ...toolContext, reviewedHandoff }, turnTools, { name, id, input })
        })
        if (!current()) throw new Error('The coordinator or group changed. Results are in the request details.')
        this.verifyRequestFiles(triggerEntry.attachments)
      }
      supplied?.verify()
      if (supplied && req.assignment && isolatedTrigger) this.verifyRequestFiles(isolatedTrigger.attachments)
      verifyConnections()
      readingRequiredSkill = false
      await engine.run({
        turnId,
        bot,
        conversation,
        route,
        system,
        tools: turnTools,
        disclose: (admitted, entries, omissions) => {
          if (signal.aborted) return
          const catalog = new Map(turnTools.map((tool) => [tool.name, tool]))
          const sources = attachmentContext(entries, this.deps)
          if (req.projectRun && req.manifestLite) sources.push(...projectSelections(store, req.projectRun.projectId, req.projectRun.runId))
          saveTurnContext(store, {
            id: turnId, botId, createdAt: startedAt, scopeId: conversationId, route: conversation.kind,
            engine: route.engine, providerId: route.provider.id, modelId: safeModelId(route.modelId, (v) => secrets.redact(v)),
            ...(req.projectRun && { projectId: req.projectRun.projectId }),
            sources, omissions: [...omissions,
              ...(bot.model.effort && !bot.model.preferencesVersion ? [
                `Saved reasoning effort: ${bot.model.effort}. This setting predates per-model controls and is passed to the provider adapter, which applies the levels it supports.`
              ] : []),
              ...(selectedResultTrigger ? ['Only the selected project result is available through read_project_result. It is checked at each tool call. Earlier chat messages and prior project summaries are excluded.'] : []),
              ...(req.projectRun && !req.manifestLite ? ['No project file access was passed to this turn.'] : []),
              ...(excluded.permission.length ? [`Turned off by permission: ${excluded.permission.join(', ')}.`] : []),
              ...(excluded.scope.length ? [`Outside this bot or chat scope: ${excluded.scope.join(', ')}.`] : [])],
            tools: admitted.map((tool) => {
              const def = catalog.get(tool.name)!
              return { ...tool, permission: def.effectivePermission ?? def.defaultPermission,
                ...(def.autoAllowedInWorkspace && { workspaceException: true }) }
            })
          })
        },
        toolContext,
        context: isolatedTrigger ? {
          botId, conversationId, lastSeenSeq: req.assignment ? isolatedTrigger.seq - 1 : 0,
          summarizedUpToSeq: 0, summary: ''
        } : turnContext,
        currentRequestId,
        verifySkills: supplied?.verify,
        verifyConnections: connections.length ? verifyConnections : undefined,
        isolatedTrigger,
        upToSeq,
        turnNote: [turnNote({ inGroup: req.inGroup, mustAnswer: req.mustAnswer, isWindingDown: !!req.isWindingDown }),
          supplied?.note,
          teamNote,
          ...(handoffLocked && !teamNote ? ['Do not contact other bots in this turn. Names in the message are references only.'] : []),
          ...(req.wake ? [`Resume work ${req.wake.id}. Check why it resumed and review any assignment receipts before submitting a result. A deadline alone never completes the job.`] : []),
          ...(selectedResultTrigger ? ['Use read_project_result for the owner’s selected evidence and instruction. If access is withheld, explain that. Cite the actual source revision and line.'] : [])
        ].filter(Boolean).join('\n'),
        recorder,
        signal,
        nameOf: (author) => speakerName(author, (id) => store.bots.get(id), userName),
        activityFor: (name, input) => this.activityFor(labels, name, input),
        passed: () => active.passed,
        runTool: (call) => this.runTool(recorder, toolContext, turnTools, call),
        // After a stop or reset, an engine's late state (an old session id) must not come back.
        saveContext: (patch) => {
          if (!signal.aborted && !isolatedTrigger && !freshSession)
            store.botContext.set({ ...store.botContext.get(conversationId, botId), ...patch })
        }
      })
      if (active.unresolvedActions.size > 0 && !signal.aborted) throw new Error('A tool action remains unresolved or its outcome is unknown. Reconcile it before accepting this run.')
    } catch (err) {
      if (!signal.aborted) {
        error = selectedResultAvailable ? SELECTED_RESULT_ERROR : secrets.redact(err instanceof Error ? err.message : String(err))
        if (!(err instanceof IncompleteTurnError)) recorder.event(`${bot.name} could not answer: ${error}`)
      }
    } finally {
      this.deps.questions.interruptTurn(turnId)
      this.active.delete(turnId)
      error = recorder.finish(signal.aborted, !!error) ?? error
      this.live.idle(bot.id, conversationId)
    }

    this.wakeBriefs()
    const posts = recorder.posts
    const outcome: TurnOutcome = error
      ? { status: 'error', posts, error }
      : signal.aborted
        ? { status: 'cancelled', posts }
        : { status: posts.length > 0 ? 'sent' : 'pass', posts }
    if (active.unresolvedActions.size) outcome.needsReconciliation = true
    else if (readingRequiredSkill && outcome.status === 'error' && !posts.length) outcome.skillRefused = true
    if (currentRequestId && outcome.status === 'sent' && !outcome.needsReconciliation) {
      const accepted = store.entries.get(currentRequestId)
      if (accepted?.meta?.requestOnly && accepted.conversationId === conversationId) {
        const { requestOnly: _, ...meta } = accepted.meta
        this.emitEntry(store.entries.update(currentRequestId, { meta }))
      }
    }
    store.turns.record({
      id: turnId,
      rootTurnId: req.root?.turnId ?? turnId,
      botId,
      conversationId,
      conversationKind: conversation.kind,
      trigger: req.trigger,
      status: outcome.status === 'error' || outcome.status === 'cancelled' || outcome.status === 'sent' ? outcome.status : 'pass',
      providerId: route.provider.id,
      modelId: route.modelId,
      ...(route.engine === 'codex' && { codexUsageState: 'unknown' as const }),
      ...recorder.usageTotals,
      startedAt,
      endedAt: Date.now(),
      ...(error && { error })
    })
    const lastPost = recorder.finalReply
    if (outcome.status === 'sent' && lastPost) bus.emit('turn:replied', {
      botId, conversationId, entryId: lastPost.id, ...(req.triggerEntryId && { triggerEntryId: req.triggerEntryId })
    })
    return { ...outcome, turnId, ...(lateBuffer && { lateReply: secrets.redact(lateBuffer).slice(0, 4000) }) }
  }

  private async runTool(
    recorder: TurnRecorder,
    toolContext: Omit<ToolContext, 'callId'>,
    turnTools: ToolDefinition[],
    call: ToolCallRequest
  ): Promise<ToolResult> {
    const labels = new Map(turnTools.map((t) => [t.name, t.activityLabel]))
    const title = this.activityFor(labels, call.name, call.input)
    const ctx = { ...toolContext, callId: call.id }
    const actionId = nativeActionId(ctx)
    recorder.toolStart(call.id, call.name, title, call.input, actionId)
    recorder.phase('tool', title)
    let result: ToolResult
    if (call.inputError) {
      result = errorResult(`Your call to ${call.name} could not be used: ${call.inputError}`)
    } else {
      result = await this.deps.tools.execute(call.name, call.input, { ...ctx, actionId })
    }
    recorder.toolEnd(call.id, result, toolContext.signal.aborted)
    if ((call.name === 'send_to_agent' || toolContext.reviewedHandoff) && !result.recovery) {
      const card = recorder.findToolEntry(call.id, [call.name])
      if (card?.toolCall?.actionId === actionId && card.toolCall.status !== 'running') this.delegations.acknowledge(actionId, card.id)
    }
    const active = this.active.get(toolContext.turnId)
    if (result.recovery) active?.unresolvedActions.add(result.recovery.actionId)
    else if (!result.isError) active?.unresolvedActions.delete(actionId)
    recorder.phase('thinking')
    return result
  }

  private activityFor(labels: Map<string, string>, name: string, input?: unknown): string {
    if (name === 'send_to_agent' && input && typeof input === 'object') {
      const to = (input as { to?: unknown }).to
      const target = typeof to === 'string' ? findBot(this.deps.store.bots.list(), to) : undefined
      return target ? `Messaging ${target.name}` : 'Messaging another bot'
    }
    return labels.get(name) ?? (name.startsWith('mcp__') ? `Using ${name.split('__')[1] ?? 'a connector'}` : `Using ${name}`)
  }

  // -------------------------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------------------------

  /**
   * After a crash or a forced quit, the newest entries can still say "streaming" or "running".
   * The application owns a single-instance lock. Run once before workers start.
   * An interrupted dispatch is unknown, not proof that the external action was cancelled.
   */
  private recoverInterruptedTurns(): void {
    const { store } = this.deps
    store.actions.recoverInterrupted()
    for (const entry of store.entries.interrupted()) {
        try {
          if (entry.isStreaming) store.entries.update(entry.id, { isStreaming: false })
          if (entry.toolCall?.status === 'running') {
            const action = entry.toolCall.actionId ? store.actions.get(entry.toolCall.actionId) : undefined
            const unknown = action?.state === 'unknown'
            const result = action?.receipt
            store.entries.update(entry.id, { toolCall: { ...entry.toolCall,
              status: unknown ? 'error' : result ? toolStatus(result, false) : 'cancelled',
              ...(unknown ? { resultText: 'Outcome unknown after interruption. Reconcile this action before retrying.' } :
                result ? { resultText: resultPreview(result) } : {}) } })
          }
        } catch (err) {
          console.warn('[runtime] could not tidy an interrupted entry:', err instanceof Error ? err.message : String(err))
        }
    }
  }

  private runFor(conversationId: Id): ConversationRun {
    let run = this.runs.get(conversationId)
    if (!run) {
      run = { stop: new AbortController(), cascades: new Set() }
      this.runs.set(conversationId, run)
    }
    return run
  }

  private membersOf(conversation: Conversation): Bot[] {
    return conversation.botIds.map((id) => this.deps.store.bots.get(id)).filter((b): b is Bot => !!b)
  }

  private track(promise: Promise<unknown>): void {
    const tracked = promise.catch((err) => {
      console.error('[runtime] background task failed:', err instanceof Error ? err.message : String(err))
    })
    this.background.add(tracked)
    void tracked.finally(() => this.background.delete(tracked))
  }

  private emitEntry(entry: Entry): void {
    const { store, bus } = this.deps
    bus.emit('conv:entry', { entry })
    const conversation = store.conversations.get(entry.conversationId)
    if (conversation) bus.emit('conv:changed', { conversation })
  }

  /** A system line in a conversation ("No one had anything to add…"). */
  private systemEvent(conversationId: Id, text: string): void {
    const entry = this.deps.store.entries.append({
      conversationId,
      kind: 'event',
      author: { kind: 'system' },
      text,
      mentions: [],
      mentionsEveryone: false,
      attachments: [],
      isStreaming: false
    })
    this.emitEntry(entry)
  }

  /** conv:changed for a conversation and, for an exchange, the conversation its chain started in. */
  private emitConversationAndRoot(conversationId: Id): void {
    const { store, bus } = this.deps
    let current = store.conversations.get(conversationId)
    for (let depth = 0; current && depth < 10; depth++) {
      bus.emit('conv:changed', { conversation: current })
      if (current.kind !== 'exchange' || !current.origin) return
      current = store.conversations.get(current.origin.conversationId)
    }
  }
}
