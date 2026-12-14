// The one gate every tool call goes through: permission (bot override > global > tool default),
// approval card when needed, execution, secret redaction and output truncation.

import type { ApprovalDecision, Bot, Id, PermissionMode, ToolInfo } from '@shared/domain'
import { activePermissionPreset, resolveToolAccess } from '@shared/permission-presets'
import { turnAccessIssue, WORKSPACE_CHANGED } from './selected-result'
import { botInactive } from '@shared/bot-availability'
import type {
  ApprovalService, EventBus, SecretVault, Store, ToolContext, ToolDefinition, ToolRegistry, ToolResult
} from '../contracts'
import { errorResult, textResult, type PlatformToolDefinition } from './define'
import { executeAction, snapshotInput } from './action-executor'

const isHandoff = (name: string) => name === 'send_to_agent' || name === 'assign_to_agent'

function grants(bot: Bot, serverId: Id) {
  return bot.mcpServerIds === 'all' || bot.mcpServerIds.includes(serverId)
}

function sharedConnections(start: Bot, current: Bot): Bot['mcpServerIds'] {
  if (start.mcpServerIds === 'all') return current.mcpServerIds
  return start.mcpServerIds.filter(id => grants(current, id))
}

/** Total characters of text a tool result may hand to a model. */
export const MAX_RESULT_CHARS = 30_000

/** Where MCP tools come from (the McpHost). */
export interface McpToolSource {
  toolsForBot(bot: Bot, cacheOnly?: boolean): Promise<ToolDefinition[]>
  /** Every enabled server's tools, for the global permissions screen. */
  allTools(cacheOnly?: boolean): Promise<ToolDefinition[]>
}

export function truncateText(text: string, max: number): string {
  if (text.length <= max) return text
  const marker = (omitted: number) => `\n\n[… ${omitted} characters omitted …]\n\n`
  const room = Math.max(0, max - marker(text.length).length)
  // Keep the start and the end: command output usually has its errors last.
  const head = Math.ceil(room * 0.7)
  const tail = room - head
  return text.slice(0, head) + marker(text.length - head - tail) + (tail > 0 ? text.slice(-tail) : '')
}

/** Redact secrets in every string inside a value (for approval cards stored in the transcript). */
function redactDeep(value: unknown, redact: (s: string) => string): unknown {
  if (typeof value === 'string') return redact(value)
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, redact))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v, redact)]))
  }
  return value
}

export function createToolRegistry(deps: {
  store: Pick<Store, 'bots' | 'conversations' | 'settings' | 'actions'>
  approvals: ApprovalService
  secrets: Pick<SecretVault, 'redact'>
  mcp: McpToolSource
  bus: EventBus
}): ToolRegistry {
  const registered = new Map<string, PlatformToolDefinition>()

  const resolve = (def: Pick<ToolDefinition, 'name' | 'defaultPermission'>, bot?: Bot) =>
    resolveToolAccess(deps.store.settings.get(), bot, def.name, def.defaultPermission)

  const mcpTools = async (bot?: Bot, cacheOnly = false): Promise<ToolDefinition[]> => {
    try {
      return bot ? await deps.mcp.toolsForBot(bot, cacheOnly) : await deps.mcp.allTools(cacheOnly)
    } catch (err) {
      console.warn('[tools] MCP tools unavailable:', err instanceof Error ? err.message : err)
      return []
    }
  }

  /** Redact every text block and keep the text of all blocks together within MAX_RESULT_CHARS. */
  const finalize = (result: ToolResult): ToolResult => {
    let budget = MAX_RESULT_CHARS
    let dropped = 0
    const content: ToolResult['content'] = []
    for (const block of result.content) {
      if (block.type !== 'text') {
        content.push(block)
        continue
      }
      // Too little room left for a useful excerpt: drop the rest instead of growing past the cap.
      if (budget < 200) {
        dropped++
        continue
      }
      const text = truncateText(deps.secrets.redact(block.text), budget)
      budget -= text.length
      content.push({ ...block, text })
    }
    if (dropped > 0) content.push({ type: 'text', text: `[… ${dropped} more text block${dropped > 1 ? 's' : ''} omitted]` })
    return { ...result, content, ...(result.display && { display: redactDeep(result.display, deps.secrets.redact) as ToolResult['display'] }) }
  }

  const setPermission = (toolName: string, mode: PermissionMode | null, botId?: Id) => {
    if (botId) {
      const bot = deps.store.bots.get(botId)
      if (!bot) throw new Error('Bot not found')
      const toolPermissions = { ...bot.toolPermissions }
      if (mode) toolPermissions[toolName] = mode
      else delete toolPermissions[toolName]
      deps.store.bots.update(botId, { toolPermissions })
      deps.bus.emit('bots:changed', { bots: deps.store.bots.list() })
    } else {
      const toolPermissions = { ...deps.store.settings.get().toolPermissions }
      if (mode) toolPermissions[toolName] = mode
      else delete toolPermissions[toolName]
      deps.bus.emit('settings:changed', { settings: deps.store.settings.update({ toolPermissions }) })
    }
  }

  const cancelled = (): ToolResult => ({ ...errorResult('Cancelled.'), outcome: 'cancelled' })
  const declined = (ctx: ToolContext): ToolResult =>
    ctx.signal.aborted
      ? cancelled()
      : { ...errorResult('The user declined this action. Do not retry it; ask them what they would like instead.'), outcome: 'denied' }

  return {
    register(def) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(def.name)) throw new Error(`Invalid tool name "${def.name}"`)
      if (def.name.startsWith('mcp__')) throw new Error('mcp__ names are reserved for MCP tools')
      if (registered.has(def.name)) throw new Error(`Tool "${def.name}" is already registered`)
      registered.set(def.name, def)
    },

    async forTurn(ctx, omitted) {
      if (botInactive(ctx.bot)) return []
      // Discovery itself starts a program or contacts a service. A changed
      // grant can narrow the set before and during discovery, never widen it.
      const initial = deps.store.bots.get(ctx.bot.id)
      if (!initial || botInactive(initial)) return []
      const ids = sharedConnections(ctx.bot, initial)
      const explore = activePermissionPreset(deps.store.settings.get(), initial.id) === 'explore'
      const connectors = explore || !ids.length ? [] : await mcpTools({ ...initial, mcpServerIds: ids }, ctx.cacheOnly)
      const live = deps.store.bots.get(initial.id)
      if (!live || botInactive(live)) return []
      const admitted: ToolDefinition[] = []
      const settings = deps.store.settings.get()
      for (const def of [...registered.values(), ...connectors]) {
        if (def.serverId && !grants(live, def.serverId)) continue
        const { mode: effectivePermission, limit } = resolveToolAccess(settings, live, def.name, def.defaultPermission)
        if (ctx.handoffLocked && isHandoff(def.name)) omitted?.(def.name, 'scope')
        else if (def.isAvailable?.(ctx) === false) omitted?.(def.name, 'scope')
        else if (effectivePermission === 'never') omitted?.(def.name, 'permission')
        else admitted.push({ ...def, effectivePermission, ...(limit && { autoAllowedInWorkspace: false }) })
      }
      return admitted
    },

    async info(botId) {
      const bot = botId ? deps.store.bots.get(botId) : undefined
      if (botId !== undefined && !bot) return []
      const defs: PlatformToolDefinition[] = [...registered.values(), ...(await mcpTools(bot, true))]
      const settings = deps.store.settings.get()
      return defs.map((def): ToolInfo => {
        const { mode, limit } = resolveToolAccess(settings, bot, def.name, def.defaultPermission)
        return {
          name: def.name,
          description: def.description,
          source: def.source,
          ...(def.serverId && { serverId: def.serverId }),
          defaultPermission: def.defaultPermission,
          effectivePermission: mode,
          ...(def.autoAllowedInWorkspace && !limit && { autoAllowedInWorkspace: true })
        }
      })
    },

    setPermission,

    async execute(name, input, ctx) {
      if (ctx.signal.aborted) return cancelled()
      if (ctx.workspaceCurrent && !ctx.workspaceCurrent())
        return { ...errorResult(WORKSPACE_CHANGED), outcome: 'denied', refusedBeforeRun: true }
      if (ctx.handoffLocked && isHandoff(name) && !ctx.reviewedHandoff)
        return { ...errorResult('The user did not select this handoff. Do not delegate again.'), outcome: 'denied', refusedBeforeRun: true }
      if (botInactive(deps.store.bots.get(ctx.bot.id) ?? ctx.bot))
        return { ...errorResult('This bot is paused or archived.'), outcome: 'denied', refusedBeforeRun: true }
      if (ctx.selectedResultAvailable && !ctx.selectedResultAvailable())
        return errorResult('The selected project result is unavailable.')
      if (ctx.grantsCurrent && !ctx.grantsCurrent())
        return { ...errorResult(ctx.projectScoped ? 'Project access changed. Check the sources before continuing.' :
          'The original permission changed. Ask the user before continuing.'), outcome: 'denied', refusedBeforeRun: true }
      if (ctx.actionId || registered.get(name)?.reviewTarget) {
        try { input = snapshotInput(input) } catch { return errorResult('Action input must be serializable JSON.') }
      }
      const isConnector = !registered.has(name) && name.startsWith('mcp__')
      // Connector identity is fixed at turn start (ctx.mcpTools): names are renumbered when grants
      // change, so a name alone could now point at another server. Without that map the call has no
      // verifiable connector authority, so deny instead of resolving by name (fail closed): a caller
      // that passes no map gets a refusal, never an unverified execution.
      if (isConnector && !ctx.mcpTools) {
        return {
          ...errorResult(`${name} has no verifiable connector grant for this turn. Do not retry it.`),
          outcome: 'denied'
        }
      }
      const ref = isConnector ? ctx.mcpTools!.get(name) : undefined
      if (isConnector && !ref) return errorResult(`Unknown tool "${name}".`)
      // Identity check by server and remote tool name only; a by-name match can no longer satisfy a connector call.
      const sameTool = (d: ToolDefinition) => d.serverId === ref!.serverId && d.remoteName === ref!.remoteName &&
        d.destinationRevision === ref!.destinationRevision && d.contractRevision === ref!.contractRevision
      /** The connector as the bot's stored grants allow it right now; undefined once the bot or the grant is gone. */
      const granted = async (): Promise<ToolDefinition | undefined> => {
        const stored = deps.store.bots.get(ctx.bot.id)
        if (!stored || botInactive(stored) || !grants(stored, ref!.serverId) ||
            activePermissionPreset(deps.store.settings.get(), stored.id) === 'explore') return
        // Checking an old grant must never connect to its replacement.
        const found = (await mcpTools({ ...stored, mcpServerIds: [ref!.serverId] }, true)).find(sameTool)
        const current = deps.store.bots.get(stored.id)
        if (found && current && grants(current, ref!.serverId)) return { ...found, name }
      }
      const revoked = (): ToolResult => ({
        ...errorResult(`${name} is no longer available to this bot: its connector was removed or changed. Do not retry it.`),
        outcome: 'denied'
      })

      let def: PlatformToolDefinition | undefined = registered.get(name)
      if (!def && isConnector) {
        // Only the turn-start identity can satisfy a connector call; a stale by-name fallback is closed.
        def = await granted()
        if (!def) return revoked()
      }
      if (!def) return errorResult(`Unknown tool "${name}".`)
      if (def.isAvailable && !def.isAvailable(ctx)) return errorResult(`${name} is not available here.`)

      // An outer assignment can still be waiting on a nested message approval.
      // Recheck all enclosing grants up to the actual effect, including after
      // asynchronous capability lookup and queueing.
      if (def.reviewTarget) {
        const parent = ctx
        const initial = resolve(def, deps.store.bots.get(ctx.bot.id) ?? ctx.bot)
        ctx = { ...ctx, grantsCurrent: () => {
          if (parent.grantsCurrent && !parent.grantsCurrent()) return false
          const bot = deps.store.bots.get(parent.bot.id)
          const conversation = deps.store.conversations.get(parent.conversation.id)
          if (!bot || botInactive(bot) || !conversation || !conversation.botIds.includes(bot.id)) return false
          if (def.isAvailable && !def.isAvailable({ ...parent, bot, conversation })) return false
          const now = resolve(def, bot)
          return now.mode !== 'never' && (initial.mode !== 'always' || now.mode === 'always')
        } }
      }

      // Limit: a call already dispatched to the connector runs to completion; revoking does not cancel it.
      const authorize = async (dispatch: () => Promise<ToolResult>): Promise<ToolResult> => {
        // Read the bot fresh: an "Always" earlier in this turn changed its overrides.
        const stored = deps.store.bots.get(ctx.bot.id)
        const bot = stored ?? ctx.bot
        if (isConnector && !(await granted())) return revoked()
        const { mode, limit } = resolve(def, bot)
        if (mode === 'never') {
          return { ...errorResult(`${name} is turned off for you. Do not try it again; tell the user if you need it.`), outcome: 'denied' }
        }

        if (name === 'skill' && !ctx.selectedSkill && ctx.loadedSkills && input && typeof input === 'object' &&
            'name' in input && typeof input.name === 'string') {
          const requested = input.name.trim().toLowerCase()
          if (ctx.loadedSkills.some(loaded => loaded.toLowerCase() === requested))
            return textResult('The selected instructions are already included in your current request.')
        }
        let autoAllowed = false
        try {
          autoAllowed = mode === 'always' || (!limit && !!def.autoAllow?.(input, ctx))
        } catch {
          autoAllowed = false
        }

        if (!autoAllowed) {
          const target = def.reviewTarget?.(input, ctx)
          if (def.reviewTarget && !target) {
            return { ...errorResult('The selected bot or skill is unavailable or ambiguous. Check the name and access first.'),
              outcome: 'denied', refusedBeforeRun: true }
          }
          let summary: string
          try {
            summary = def.summarize?.(input, ctx) ?? `${def.activityLabel}: ${JSON.stringify(input)}`
          } catch {
            summary = `${def.activityLabel}: ${JSON.stringify(input)}`
          }
          const files = ctx.reviewedHandoff?.files
          const selected = ctx.reviewedHandoff?.skills
          if (selected?.length) summary += '\nSelected skills: ' + selected.map(item => '$' + item.name).join(', ')
          if (files?.length) {
            summary += '\nFiles to share\n' + files.map(file =>
              `${file.name} · ${file.sizeBytes} bytes · ${file.sha256?.slice(0, 12) ?? 'unknown'}`).join('\n')
          }
          let decision: ApprovalDecision
          try {
            decision = await deps.approvals.request({
              ctx,
              toolName: name,
              ...(isConnector && { toolLabel: deps.secrets.redact(def.activityLabel) }),
              summary: deps.secrets.redact(target ? target.label + '\n' + summary : summary),
              toolInput: redactDeep(files?.length ? { request: input,
                sharedFiles: files.map(file => ({ name: file.name, bytes: file.sizeBytes, sha256: file.sha256 })) } : input,
              deps.secrets.redact)
            })
          } catch (err) {
            return errorResult(`Could not ask the user for approval: ${err instanceof Error ? err.message : String(err)}`)
          }
          if (isConnector && !(await granted())) return revoked()
          if (decision === 'always') {
            if (ctx.signal.aborted) return cancelled()
            const issue = turnAccessIssue(ctx)
            if (issue) return { ...errorResult(issue), outcome: 'denied', refusedBeforeRun: true }
          }
          if (decision !== 'never' && decision !== 'deny' && target &&
              (!ctx.grantsCurrent?.() || target.revision !== def.reviewTarget?.(input, ctx)?.revision)) {
            return { ...errorResult('The bot, model or skill changed during review. Nothing ran. Check the current selection and try again.'),
              outcome: 'denied', refusedBeforeRun: true }
          }
          const current = resolve(def, deps.store.bots.get(ctx.bot.id) ?? bot)
          if ((decision === 'always' && !limit && !current.limit && current.mode !== 'never') || decision === 'never') {
            try {
              setPermission(name, decision, bot.id)
            } catch (err) {
              console.warn('[tools] could not save permission:', err instanceof Error ? err.message : err)
            }
          }
          if (decision === 'deny' || decision === 'never') return { ...declined(ctx), refusedBeforeRun: true }
        }

        if (ctx.signal.aborted) return cancelled()
        // The approval card may have been open a while: check the grant again right before dispatch.
        if (isConnector && !(await granted())) return revoked()
        if (ctx.workspaceCurrent && !ctx.workspaceCurrent())
          return { ...errorResult(WORKSPACE_CHANGED), outcome: 'denied', refusedBeforeRun: true }
        const current = resolve(def, deps.store.bots.get(ctx.bot.id) ?? bot)
        if (botInactive(deps.store.bots.get(ctx.bot.id) ?? bot) || current.mode === 'never' || (autoAllowed && current.mode === 'ask' && (current.limit || mode === 'always'))) {
          return { ...errorResult('The permission changed before this action ran.'), outcome: 'denied' }
        }
        if (ctx.selectedResultAvailable && !ctx.selectedResultAvailable())
          return errorResult('The selected project result is unavailable.')
        if (ctx.grantsCurrent && !ctx.grantsCurrent())
          return { ...errorResult('The permission changed before this action ran.'), outcome: 'denied', refusedBeforeRun: true }
        return dispatch()
      }
      if (ctx.actionId && !def.requiresLiveRead) return executeAction({ actions: deps.store.actions, ctx, def, input, finalize, authorize })
      try { return finalize(await authorize(() => def.execute(input, ctx))) }
      catch (err) { return finalize(errorResult(`${name} failed: ${err instanceof Error ? err.message : String(err)}`)) }
    }
  }
}
