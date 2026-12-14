// Maps every IPC channel in src/shared/ipc.ts to a main-process service call.
// Handlers stay thin: validation and behaviour live in the services.

import { calendarHistory } from '../routines/calendar-history'
import { settingsFields } from '@shared/background-settings'
import { pinBotWorkspace, validWorkspaceRoot } from '../store/workspaces'
import { currentRecipient, teamDirectory } from '../agent/team'
import { prepareSkill } from '../agent/selected-skills'
import { availabilityIssue, botInactive } from '@shared/bot-availability'
import { getWorkflowService, workflowHandlers } from '../workflows/service'
import { contentLibraryHandlers } from '../content-library/files'
import { reportHandlers } from '../dashboard/reports'
import { linkedCsvHandlers } from '../dashboard/linked-csv'
import { checkAppUpdate } from '../platform/app-update'
import { dashboardHandlers } from '../dashboard/dashboard'
import { taskMetadataHandlers } from '../activity/task-metadata'
import { listActivity } from '../activity/activity'
import { app, BrowserWindow, ipcMain } from 'electron'
import { MAX_GROUP_BOTS } from '@shared/domain'
import type { InvokeChannel, InvokeMap } from '@shared/ipc'
import type { Services } from '../contracts'
import { assertRemovableBot } from '../store/bots'
import { selectedModelRoute } from '../providers/model-preferences'
import { createSnapshotService } from '../attachments/snapshots'
import { encryptionAvailable, pickFiles } from '../platform/electron'
import { revisionText } from '../attachments/project-reads'
import { workScope } from '../store/work-scope'
import { checkWorkInputs } from '../store/accepted-work-pages'
import { workBriefs } from '../store/work-briefs'
import { deliverWorkReplies } from '../agent/work-brief-tools'
import { notifyProject, projectContentHandlers } from './project-content'
import { turnContextHandlers } from '../store/turn-context'
import { projectSessionHandlers } from './project-sessions'
import { improvementHandlers } from './project-improvements'
import { escalationHandlers } from './escalations'
import { startOfLocalDay } from '../store/turns'
import type { PlatformStore } from '../store'
import { exchangeActivityHandlers } from './exchange-activity'
import { htmlPreviews } from '../platform/html-preview'
import { printDocument } from '../platform/export-pdf'

type Handler<C extends InvokeChannel> = (req: InvokeMap[C]['req']) => Promise<InvokeMap[C]['res']> | InvokeMap[C]['res']
type HandlerTable = { [C in InvokeChannel]: Handler<C> }

export function buildHandlers(s: Services, getWindow: () => BrowserWindow | null): HandlerTable {
  const emitBots = () => s.bus.emit('bots:changed', { bots: s.store.bots.list() })
  const checkActivation = (id: string) => {
    // Earlier versions allowed a user to switch on an individual connection.
    // Keep such a live connection usable. Once off it requires bundle review.
    if (s.plugins?.pendingActivation().has(id) && !s.mcp.list().some(row => row.server.id === id && row.server.enabled)) {
      throw new Error('Review activation in Skills & plugins before turning on this connection.')
    }
  }
  // An omitted selection from any renderer must never mean "all connections".
  const reviewed = (options: InvokeMap['bots:import-recipe']['req']['options']) =>
    ({ ...options, connectorNames: options?.connectorNames ?? [] })
  const pendingModelChanges = new Map<string, symbol>()
  let defaultModelChange = 0

  // The journey repositories live on the concrete PlatformStore (added in M1a); the base
  // Store contract does not declare them, so narrow once for the journey channels below.
  const store = s.store as PlatformStore

  return {
    ...workflowHandlers(s, store),
    ...dashboardHandlers(store.db, s.bus),
    ...linkedCsvHandlers(store.db, s.bus, async () => {
      const win = getWindow()
      if (!win || win.isDestroyed()) throw new Error('Open faibots to choose a CSV file.')
      const files = await pickFiles(win, { title: 'Link a local CSV file', filters: [{ name: 'CSV files', extensions: ['csv'] }], single: true })
      return files[0]
    }),
    ...reportHandlers(store.db, s.bus),
    ...contentLibraryHandlers(store.db),
    'preview:html-open': (request) => {
      const win = getWindow()
      if (!win || win.isDestroyed()) throw new Error('The faibots window is unavailable.')
      return htmlPreviews.open(win.webContents.id, request)
    },
    'preview:html-close': (request) => {
      const win = getWindow()
      if (win && !win.isDestroyed()) htmlPreviews.close(win.webContents.id, request)
    },
    'marketplace:list': () => s.marketplace!.listRecipes(s.store.settings.get().marketplaceOrigins),
    'marketplace:review': ({ id }) => s.marketplace!.reviewRecipe(id),
    'marketplace:pending': () => s.marketplace!.pending(),
    'marketplace:dismiss': ({ token }) => s.marketplace!.dismiss(token),
    'marketplace:import': ({ token, options }) => {
      const bot = s.marketplace!.importRecipe(token, reviewed(options))
      if (options?.includeRoutines) s.bus.emit('routines:changed', { botId: bot.id })
      return bot
    },
    'knowledge:list': ({ botId }) => s.knowledge!.list(botId),
    'knowledge:propose': ({ botId, change }) => s.knowledge!.propose(botId, change),
    'knowledge:decide': req => s.knowledge!.decide(req),
    'knowledge:source': ({ botId, id }) => s.knowledge!.source(botId, id),
    'capture:previews': () => s.contextCapture!.previews(),
    'capture:select': ({ token }) => s.contextCapture!.select(token),
    'capture:save': ({ token, region }) => s.contextCapture!.save(token, region),
    'capture:discard': () => s.contextCapture!.discard(),
    'meetings:list': ({ botId }) => s.meetings!.list(botId),
    'meetings:start': req => s.meetings!.start(req),
    'meetings:append': req => s.meetings!.append(req),
    'meetings:stop': ({ id, interrupted }) => s.meetings!.stop(id, interrupted),
    'meetings:transcribe': req => s.meetings!.transcribe(req),
    'meetings:transcript': req => s.meetings!.saveTranscript(req),
    'meetings:summarize': req => s.meetings!.summarize(req),
    'meetings:review': req => s.meetings!.review(req),
    'meetings:cancel': ({ id }) => s.meetings!.cancel(id),
    'meetings:delete-audio': req => s.meetings!.deleteAudio(req),
    'meetings:delete': req => s.meetings!.delete(req),
    'meetings:save-project': ({ id, projectId, ...review }) => s.meetings!.saveProject(id, projectId, review),
    ...exchangeActivityHandlers(store.db,(room,entryId) => s.runtime.streamingText(room,entryId)),
    ...projectContentHandlers(s, store),
    'work:scope': ({ conversationId, id }) => workScope(store, s, conversationId, id),
    'work:list': ({ conversationId }) => workBriefs(store.db).ownerList(conversationId),
    'work:check-inputs': ({ conversationId, id, revision }) => {
      const brief = workBriefs(store.db).get(id, conversationId)
      if (brief.revision !== revision || (brief.state !== 'review' && brief.state !== 'accepted'))
        throw new Error('Review the latest result before checking its inputs.')
      return checkWorkInputs(store, s, brief)
    },
    'work:decide': async (req) => {
      const work = workBriefs(store.db)
      if (req.decision === 'accept') {
        const brief = work.get(req.id, req.conversationId)
        // Keep a repeat of an already recorded decision idempotent. A prior
        // preview, on the other hand, is never authority to accept stale inputs.
        if (brief.state === 'review' && brief.revision === req.revision) {
          const check = checkWorkInputs(store, s, brief)
          if (check.status !== 'checked' && req.acknowledgedInputWarning !== check.status)
            return { ...brief, inputWarning: check.status }
        }
      }
      const result = work.decide(req.conversationId, req)
      if (req.decision === 'cancel') s.runtime.cancelBrief(req.id)
      s.bus.emit('work:changed', { conversationId: req.conversationId })
      await deliverWorkReplies(store, s.runtime)
      return result
    },
    ...turnContextHandlers(s, store),
    ...projectSessionHandlers(s, store),
    ...improvementHandlers(s, store),
    ...escalationHandlers(s, store),
    'app:check-update': () => checkAppUpdate(app.getVersion()),
    'app:info': () => ({
      name: app.getName(),
      version: app.getVersion(),
      dataDir: s.dataDir,
      platform: process.platform,
      // False is the warning state: OS encryption unavailable, so no NEW secrets can be stored
      // (existing ones stay readable). The renderer can show this without a dedicated event.
      encryptionAvailable: encryptionAvailable()
    }),

    // Bots
    'bots:list': () => s.store.bots.list(),
    'bots:workspace': ({ id }) => pinBotWorkspace(store, id).path,
    'team:directory': () => teamDirectory(s),
    'bots:create': async (req) => {
      const model = req.model && await selectedModelRoute(req.model, store.providers.get(req.model.providerId), id => s.providers.models(id))
      // Manual creation, like a recipe import, needs a deliberate connection
      // choice. Discovery can contact a service before a tool is ever called.
      const bot = s.store.bots.create({ ...req, model, mcpServerIds: req.mcpServerIds ?? [] })
      emitBots()
      return bot
    },
    'bots:update': async ({ id, patch }) => {
      if (patch.model) {
        const choice = Symbol()
        pendingModelChanges.set(id, choice)
        try {
          const model = await selectedModelRoute(patch.model, store.providers.get(patch.model.providerId), providerId => s.providers.models(providerId))
          if (pendingModelChanges.get(id) !== choice) throw new Error('A newer model selection replaced this choice.')
          patch = { ...patch, model }
        } finally {
          if (pendingModelChanges.get(id) === choice) pendingModelChanges.delete(id)
        }
      }
      const bot = s.store.bots.update(id, patch)
      if (botInactive(bot)) s.runtime.stopBot(id)
      emitBots()
      return bot
    },
    'bots:delete': ({ id }) => {
      assertRemovableBot(s.store.bots.get(id))
      // Stop the bot's running turns first; the store then removes its dm and exchanges, drops it
      // from groups and emits conv:deleted / conv:changed itself.
      for (const conversation of s.store.conversations.list()) {
        if (conversation.botIds.includes(id)) s.runtime.stop(conversation.id)
      }
      s.runtime.stopBot(id)
      s.store.bots.delete(id)
      emitBots()
    },
    'activity:list': req => listActivity(store.db, req, () => getWorkflowService(store, s.runtime, s.mcp, s.bus)),
    ...taskMetadataHandlers(store.db),
    'skills:read-for-edit': ({ id }) => s.skillReview!.read(id),
    'skills:preview-edit': req => s.skillReview!.preview(req),
    'skills:apply-edit': ({ token }) => s.skillReview!.apply(token),
    'skills:delete-reviewed': ({ id, expectedRevision }) => s.skillReview!.delete(id, expectedRevision),
    'plugins:directory': () => s.plugins!.directory(),
    'plugins:list': () => s.plugins!.list(),
    'plugins:catalog': () => s.plugins!.catalog(),
    'plugins:preview': ({ manifest }) => s.plugins!.preview(manifest),
    'plugins:preview-action': ({ id, action }) => s.plugins!.previewAction(id, action),
    'plugins:apply': ({ token }) => s.plugins!.apply(token),
    'bots:preview-recipe': ({ recipe }) => s.recipes.previewRecipe(recipe),
    'bots:export-recipe': ({ id, options }) => s.recipes.exportRecipe(id, options),
    'bots:import-recipe': ({ recipe, options }) => {
      const bot = s.recipes.importRecipe(recipe, reviewed(options))
      emitBots()
      if (options?.includeRoutines) s.bus.emit('routines:changed', { botId: bot.id })
      return bot
    },

    // Conversations
    'conv:list': () => s.store.conversations.list(),
    'conv:open-dm': ({ botId }) => s.runtime.openDm(botId),
    'conv:create-group': (req) => s.runtime.createGroup(req),
    'conv:update': ({ id, patch, invite }) => {
      const current = s.store.conversations.get(id)
      if (!current) throw new Error('Conversation not found')
      if (invite) {
        const bot = currentRecipient(store, invite)
        if (current.botIds.includes(bot.id) || JSON.stringify(patch.botIds) !== JSON.stringify([...current.botIds, bot.id]))
          throw new Error('Group membership changed. Review the members before inviting someone.')
      }
      if (patch.botIds !== undefined) {
        if (current.kind !== 'group') throw new Error('Only group members can be changed')
        if (patch.botIds.length === 0) throw new Error('A group needs at least one bot')
        if (new Set(patch.botIds).size !== patch.botIds.length) throw new Error('A bot can only be in a group once')
        if (patch.botIds.length > MAX_GROUP_BOTS) throw new Error(`A group has at most ${MAX_GROUP_BOTS} bots`)
        if (patch.botIds.some((botId) => !s.store.bots.get(botId))) throw new Error('Bot not found')
        for (const botId of patch.botIds) {
          if (current.botIds.includes(botId)) continue
          const issue = availabilityIssue(s.store.bots.get(botId))
          if (issue) throw new Error(issue)
        }
      }
      // A removed member stops its turn in this group.
      if (patch.botIds !== undefined && current.botIds.some((botId) => !patch.botIds!.includes(botId))) {
        s.runtime.stop(id)
      }
      const conversation = s.store.conversations.update(id, {
        ...(patch.title !== undefined && { title: patch.title }),
        ...(patch.botIds !== undefined && { botIds: patch.botIds }),
        ...(patch.notes !== undefined && { notes: patch.notes }),
        ...(patch.group && current.group && { group: { ...current.group, ...patch.group } })
      })
      s.bus.emit('conv:changed', { conversation })
      return conversation
    },
    'conv:delete': ({ id }) => {
      const conversation = s.store.conversations.get(id)
      if (conversation?.kind === 'dm') assertRemovableBot(s.store.bots.get(conversation.botIds[0]!))
      s.runtime.stop(id)
      s.store.conversations.delete(id)
      s.bus.emit('conv:deleted', { conversationId: id })
    },
    'conv:entries': ({ conversationId, beforeSeq, limit }) =>
      s.store.entries.page(conversationId, { beforeSeq, limit: Math.min(limit ?? 100, 500) }),
    'conv:send': (req) => {
      if (typeof req.clientNonce === 'string' && /^(?:project-result-|work-)/.test(req.clientNonce))
        throw new Error('This message ID is reserved for a saved application request.')
      return s.runtime.send(req)
    },
    'conv:stop': ({ conversationId }) => s.runtime.stop(conversationId),
    'conv:reset': ({ conversationId }) => s.runtime.reset(conversationId),
    'conv:mark-read': ({ conversationId }) => {
      const conversation = s.store.conversations.update(conversationId, { unreadCount: 0 })
      s.bus.emit('conv:changed', { conversation })
    },
    'conv:live-states': () => s.runtime.liveStates(),

    // Approvals
    'approval:resolve': ({ approvalId, decision }) => s.approvals.resolve(approvalId, decision),
    'questions:respond': request => s.questions.respond(request),

    // Memory
    'memory:list': ({ botId, query, limit }) => s.memory.list(botId, { query, limit }),
    'memory:add': ({ botId, text, pinned }) => s.memory.add({ botId, text, pinned, createdBy: 'user' }),
    'memory:update': ({ id, patch }) => s.memory.update(id, patch),
    'memory:delete': ({ id }) => s.memory.delete(id),
    'memory:get-profile': ({ botId }) => s.memory.getProfile(botId),
    'memory:set-profile': ({ botId, content }) => s.memory.setProfile(botId, content),

    // Skills
    'skills:list': ({ botId }) => s.skills.list(botId),
    'skills:get': ({ id }) => s.skills.get(id),
    'skills:prepare': req => prepareSkill(s, req),
    'skills:save': (req) => s.skills.save(req),
    'skills:delete': ({ id }) => s.skills.delete(id),
    'skills:import-files': ({ paths, assignToBotId }) => s.skills.importFiles(paths, assignToBotId),
    'skills:rescan': () => s.skills.rescan(),

    // Tools
    'tools:list': ({ botId }) => s.tools.info(botId),
    'tools:set-permission': ({ toolName, botId, mode }) => s.tools.setPermission(toolName, mode, botId),
    'tools:set-preset': ({ botId, preset }) => {
      let patch: Partial<import('@shared/domain').AppSettings>
      if (botId !== undefined) {
        if (!s.store.bots.get(botId)) throw new Error('Bot not found')
        const botPermissionPresets = { ...s.store.settings.get().botPermissionPresets }
        if (preset) botPermissionPresets[botId] = preset
        else delete botPermissionPresets[botId]
        patch = { botPermissionPresets }
      } else {
        patch = { permissionPreset: preset ?? 'configured' }
      }
      const settings = s.store.settings.update(patch)
      s.bus.emit('settings:changed', { settings })
      return settings
    },

    // MCP
    'mcp:list': () => {
      const pending = s.plugins?.pendingActivation()
      return s.mcp.list().map(row => {
        const pendingBundle = pending?.get(row.server.id)
        return pendingBundle ? { ...row, pendingBundle } : row
      })
    },
    'mcp:save': (req) => {
      if (req.id && req.enabled !== false) checkActivation(req.id)
      return s.mcp.save(req)
    },
    'mcp:delete': ({ id }) => s.mcp.delete(id),
    'mcp:restart': ({ id }) => s.mcp.restart(id),
    'mcp:auth-status': ({ id }) => s.mcp.authStatus(id),
    'mcp:authorize': ({ id }) => {
      checkActivation(id)
      return s.mcp.authorize(id)
    },
    'mcp:cancel-auth': ({ id }) => s.mcp.cancelAuth(id),
    'mcp:disconnect': ({ id }) => s.mcp.disconnect(id),
    'mcp:tools': ({ id, cacheOnly }) => s.mcp.tools(id, cacheOnly),
    'mcp:import': ({ source, json }) => s.mcp.import(source, json),

    // Providers
    'providers:list': () => s.providers.list(),
    'providers:save': (req) => s.providers.save(req),
    'providers:delete': ({ id }) => s.providers.delete(id),
    'providers:test': ({ id }) => s.providers.test(id),
    'providers:models': ({ id }) => s.providers.models(id),

    // Secrets
    'secrets:list': ({ botId }) => s.secrets.list(botId),
    'secrets:set': (req) => s.secrets.set(req),
    'secrets:delete': ({ id }) => s.secrets.delete(id),

    // Routines
    'routines:list': ({ botId }) => s.routines.list(botId),
    'routines:save': (req) => s.routines.save(req, 'user'),
    'routines:delete': ({ id }) => s.routines.delete(id),
    'routines:run-now': ({ id }) => s.routines.runNow(id, 'manual'),
    'routines:retry': ({ runId, confirmed }) => s.routines.retry(runId, confirmed),
    'routines:calendar-history': req => calendarHistory(store.db, req),
    'routines:runs': (filter) => s.routines.runs(filter),
    'routines:webhook-token': ({ id }) => ({
      token: s.routines.newWebhookToken(id),
      url: s.webhooks.url(id, s.store.settings.get().webhooks.port)
    }),
    'routines:webhook-status': async () => {
      const status = await s.webhooks.settled()
      const { enabled, port } = s.store.settings.get().webhooks
      const current = enabled && status.port === port
      return { enabled, listening: current && status.listening, port, ...(current && status.error && { error: status.error }) }
    },

    // Usage
    'usage:summary': ({ days }) => {
      const count = Math.min(Math.max(Math.round(days) || 1, 1), 366)
      const today = new Date(startOfLocalDay(Date.now()))
      // Calendar arithmetic, so a daylight-saving change inside the range does not shift days.
      const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (count - 1)).getTime()
      return s.store.turns.summary(from, Date.now() + 1)
    },

    // Settings
    'settings:get': () => s.store.settings.get(),
    'settings:update': async (patch) => {
      // Availability changes go through bots:update, which also cancels outstanding work.
      if (Object.hasOwn(patch, 'botAvailability')) throw new Error('Change availability from the bot profile.')
      if (Object.hasOwn(patch, 'workspaceOrigins')) throw new Error('Bot folder ownership is managed by faibots.')
      if (Object.hasOwn(patch, 'workspaceRoot') && !validWorkspaceRoot(patch.workspaceRoot!))
        throw new Error('Choose a workspace folder or enter its full path.')
      if (Object.hasOwn(patch, 'marketplaceOrigins')) throw new Error('Only bot imports can record a marketplace origin.')
      if (patch.defaultModel !== undefined) {
        const choice = ++defaultModelChange
        if (patch.defaultModel) {
          const route = patch.defaultModel
          const model = await selectedModelRoute(route, store.providers.get(route.providerId), id => s.providers.models(id))
          if (choice !== defaultModelChange) throw new Error('A newer default model replaced this choice.')
          patch = { ...patch, defaultModel: model }
        }
      }
      const settings = s.store.settings.update(settingsFields(s.store.settings.get(), patch))
      s.bus.emit('settings:changed', { settings })
      return settings
    },

    // Journey: record-only projects, note sources and artifacts (M1b slice)
    'projects:list': () => store.projects.list(),
    'projects:get': ({ id }) => {
      const project = store.projects.get(id)
      if (!project) throw new Error('Project not found')
      return project
    },
    'projects:create': ({ name, description }) => {
      const project = store.projects.create({ name, description })
      s.bus.emit('projects:changed', {})
      return project
    },
    'projects:attach-notes': ({ projectId, paths }) => {
      if (!Array.isArray(paths) || paths.length === 0) throw new Error('Pick at least one note file')
      const snapshots = createSnapshotService({
        attachments: s.attachments,
        projects: store.projects,
        projectSources: store.projectSources
      })
      let added
      try { added = snapshots.attach(projectId, paths) }
      catch (error) {
        const detail = error instanceof Error && !('code' in error) ? error.message : 'Check available space and try again.'
        throw new Error(`No notes from this selection were added. ${detail}`)
      }
      notifyProject(s, projectId)
      return added
    },
    'projects:list-sources': ({ projectId }) => {
      if (!store.projects.get(projectId)) throw new Error('Project not found')
      return store.projectContent.library(projectId).filter(item => item.readable && item.selected).map(item => item.source)
    },
    'artifacts:list': ({ projectId }) => {
      if (!store.projects.get(projectId)) throw new Error('Project not found')
      // Owner-saved chat results are private Space Pages with their own live access checks.
      return store.artifacts.listByProject(projectId).filter((artifact) => artifact.kind !== 'work-result').map((artifact) => {
        const revisions = store.artifacts.revisions(artifact.id)
        const latest = revisions[revisions.length - 1]
        // The latest revision's content is shown only when the workspace deliverable file still
        // matches the recorded snapshot hash (verified read; never a stale or guessed body).
        let content: string | undefined
        const file = latest?.provenance.file
        if (file && latest) {
          try {
            content = revisionText(store, projectId, latest, s.dataDir, s.attachments)
          } catch {
            // Unreadable or moved workspace: no content, the revision record stays authoritative.
          }
        }
        return {
          artifact,
          revisions: revisions.map((revision) => ({ ...revision, reviews: store.artifacts.reviews(revision.id) })),
          ...(content !== undefined && { content })
        }
      })
    },
    'projects:start-mission': ({ projectId }) => s.missions.start(projectId),
    'projects:list-runs': ({ projectId, limit }) => {
      if (!store.projects.get(projectId)) throw new Error('Project not found')
      return s.missions.runs(projectId, limit)
    },

    'export:pdf': printDocument,
    'dialog:open-files': (req) => pickFiles(getWindow(), req)
  }
}

/** Register the table with ipcMain. Errors reach the renderer as rejected promises with a message. */
export function registerHandlers(table: HandlerTable, getWindow: () => BrowserWindow | null): void {
  for (const channel of Object.keys(table) as InvokeChannel[]) {
    const fn = table[channel] as (req: unknown) => unknown
    ipcMain.handle(channel, async (event, req) => {
      const win = getWindow()
      if (!win || win.isDestroyed() || win.webContents !== event.sender ||
          event.sender.isDestroyed() || event.senderFrame !== event.sender.mainFrame) {
        throw new Error('This action is available only in the faibots window.')
      }
      try {
        return await fn(req)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.error(`[ipc] ${channel} failed:`, message)
        throw new Error(message)
      }
    })
  }
}
