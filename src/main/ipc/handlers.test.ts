import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INVOKE_CHANNELS, type InvokeMap } from '@shared/ipc'
import type { ModelInfo } from '@shared/domain'
import type { BrowserWindow } from 'electron'
import type { Services } from '../contracts'
import { createAttachmentStore } from '../attachments/attachments'
import { MAX_NOTE_BYTES } from '../attachments/snapshots'
import { workflowRepository } from '../workflows/repository'
import { openStore, type PlatformStore } from '../store'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

const handle = vi.fn()
vi.mock('electron', () => ({
  app: { getName: () => 'faibots', getVersion: () => '0.1.0' },
  BrowserWindow: class {},
  ipcMain: { handle: (...args: unknown[]) => handle(...args) },
  dialog: {},
  Notification: class {},
  safeStorage: { isEncryptionAvailable: () => true }
}))

const { buildHandlers, registerHandlers } = await import('./handlers')

function testWindow(): BrowserWindow {
  return { isDestroyed: () => false, webContents: { mainFrame: {}, isDestroyed: () => false } } as unknown as BrowserWindow
}

describe('IPC handlers', () => {
  it('starts manual specialists without discovery access and preserves explicit grants', async () => {
    const store = openStore(':memory:', { homeDir: tmpdir() })
    try {
      const previous = store.bots.create({ name: 'Existing', mcpServerIds: 'all' })
      const api = buildHandlers({ store, bus: { emit: vi.fn() } } as unknown as Services, () => null)
      const manual = await api['bots:create']({ name: 'Manual' })
      const scoped = await api['bots:create']({ name: 'Scoped', mcpServerIds: ['connector-a'] })
      const broad = await api['bots:create']({ name: 'All', mcpServerIds: 'all' })
      expect(store.bots.get(manual.id)?.mcpServerIds).toEqual([])
      expect(store.bots.get(scoped.id)?.mcpServerIds).toEqual(['connector-a'])
      expect(store.bots.get(broad.id)?.mcpServerIds).toBe('all')
      expect(store.bots.get(previous.id)?.mcpServerIds).toBe('all')
    } finally { store.close() }
  })

  it('keeps folder ownership out of settings edits and looks up folders by existing bot id', async () => {
    const store = openStore(':memory:', { homeDir: tmpdir() })
    try {
      const api = buildHandlers({ store } as unknown as Services, () => null)
      const bot = store.bots.create({ name: 'Reports' })
      const folder = await api['bots:workspace']({ id: bot.id })
      const owners = store.settings.get().workspaceOrigins!
      await expect(api['settings:update']({ workspaceOrigins: { ...owners, handles: { [bot.id]: 'somebody-else' } } })).rejects.toThrow(/ownership/)
      await expect(api['settings:update']({ workspaceRoot: '..' })).rejects.toThrow(/full path/)
      expect(await api['bots:workspace']({ id: bot.id })).toBe(folder)
      expect(() => api['bots:workspace']({ id: 'missing' })).toThrow(/not found/)
    } finally { store.close() }
  })

  it('prevents forged marketplace origins in general settings', async () => {
    const store = openStore(':memory:', { homeDir: tmpdir() })
    try {
      const api = buildHandlers({ store } as unknown as Services, () => null)
      await expect(api['settings:update']({ marketplaceOrigins: {} })).rejects.toThrow(/marketplace origin/)
      expect(store.settings.get().marketplaceOrigins).toBeUndefined()
    } finally { store.close() }
  })

  it('never grants unselected recipe connections and refreshes imported routines', async () => {
    const store = openStore(':memory:', { homeDir: tmpdir() })
    try {
      const bot = store.bots.create({ name: 'Test importer' })
      const emit = vi.fn()
      const importRecipe = vi.fn(() => bot)
      const api = buildHandlers({ store, bus: { emit }, recipes: { importRecipe }, marketplace: { importRecipe } } as unknown as Services, () => null)
      await api['bots:import-recipe']({ recipe: {} })
      expect(importRecipe).toHaveBeenCalledWith({}, { connectorNames: [] })
      for (const action of [
        () => api['bots:import-recipe']({ recipe: {}, options: { includeRoutines: true } }),
        () => api['marketplace:import']({ token: 'reviewed', options: { includeRoutines: true } })
      ]) {
        emit.mockClear()
        await action()
        expect(importRecipe).toHaveBeenLastCalledWith(expect.anything(), { includeRoutines: true, connectorNames: [] })
        expect(emit).toHaveBeenCalledWith('routines:changed', { botId: bot.id })
      }
    } finally { store.close() }
  })

  it('preserves the newest model choice when an older catalog check finishes later', async () => {
    const store = openStore(':memory:', { homeDir: tmpdir() })
    try {
      const provider = store.providers.save({ kind: 'claude-code', label: 'Claude', enabled: true, hasApiKey: false, defaultModelId: 'old' })
      const bot = store.bots.create({ name: 'Reviewer' })
      let finish!: (rows: ModelInfo[]) => void
      const catalog = new Promise<ModelInfo[]>(resolve => { finish = resolve })
      const handlers = buildHandlers({ store, bus: { emit: vi.fn() }, providers: { models: () => catalog } } as unknown as Services, () => null)
      const update = handlers['bots:update']
      const oldChoice = update({ id: bot.id, patch: { model: { providerId: provider.id, modelId: 'old', speed: 'fast' } } })
      const newRoute = { providerId: provider.id, modelId: 'new' }
      await update({ id: bot.id, patch: { model: newRoute } })
      finish([{ id: 'old', label: 'Old', supportsTools: true, speedTiers: ['fast'] }])
      await expect(oldChoice).rejects.toThrow('newer model selection')
      await expect(update({ id: bot.id, patch: { model: { ...newRoute, speed: 'fast' } } })).rejects.toThrow('speed')
      expect(store.bots.get(bot.id)?.model).toEqual(newRoute)
    } finally {
      store.close()
    }
  })
  it('validates optional workspace defaults before future bots can inherit a confirmation', async () => {
    const store = openStore(':memory:', { homeDir: tmpdir() })
    try {
      const provider = store.providers.save({ kind: 'codex', label: 'Fixture', enabled: true, defaultModelId: 'one', hasApiKey: false })
      const models = vi.fn(async () => [{ id: 'one', label: 'One', supportsTools: true, speedTiers: ['fast'] }])
      const handlers = buildHandlers({ store, providers: { models }, bus: { emit: vi.fn() } } as unknown as Services, () => null)
      const forged = { providerId: provider.id, modelId: '', speed: 'ultrafast' as const, preferencesVersion: 1 as const }
      await expect(handlers['settings:update']({ defaultModel: forged })).rejects.toThrow('speed')
      expect(store.settings.get().defaultModel).toBeNull()
      await handlers['settings:update']({ defaultModel: { ...forged, speed: 'fast' } })
      expect(store.settings.get().defaultModel).toMatchObject({ speed: 'fast', preferencesContext: { modelId: 'one', providerUpdatedAt: provider.updatedAt } })
    } finally {
      store.close()
    }
  })

  it('applies only the edited background fields to the latest stored settings and pushes the complete state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'faibots-controls-'))
    const open = () => openStore(join(dir, 'test.db'), { homeDir: dir })
    let store = open()
    try {
      const emit = vi.fn()
      const save = buildHandlers({ store, bus: { emit } } as unknown as Services, () => null)['settings:update']
      const initial = store.settings.get().background
      // The tray changes the workspace pause while the preferences view is open.
      store.settings.update({ background: { ...initial, routinesPaused: true } })
      const saved = await save({ background: { activityPreviews: false } })
      expect(saved.background).toEqual({ ...initial, activityPreviews: false, routinesPaused: true })
      expect(emit).toHaveBeenLastCalledWith('settings:changed', { settings: saved })
      await save({ webhooks: { port: 46291 } })
      await save({ webhooks: { enabled: false } })
      await expect(save({ background: { routinesPaused: 0 as never } })).rejects.toThrow(/background/i)
      await expect(save({ background: { extra: true } as never })).rejects.toThrow(/background/i)
      await expect(save({ webhooks: { enabled: 'false' as never } })).rejects.toThrow(/webhook/i)
      await expect(save({ webhooks: { port: 1024.5 } })).rejects.toThrow(/port/i)
      expect(emit).toHaveBeenCalledTimes(3)
      store.close()
      store = open()
      expect(store.settings.get()).toMatchObject({
        background: saved.background, webhooks: { enabled: false, port: 46291 }
      })
    } finally {
      store.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('checks the Electron app version on request using the official public release metadata', async () => {
    const store = openStore(':memory:', { homeDir: tmpdir() })
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({
      tag_name: 'v1.2.0', draft: false, prerelease: false, published_at: '2026-11-25T16:00:00Z'
    }))
    try {
      const table = buildHandlers({ store } as unknown as Services, () => null)
      expect(request).not.toHaveBeenCalled()
      expect(await table['app:check-update'](undefined)).toEqual({
        status: 'available', installedVersion: '0.1.0', latestVersion: '1.2.0', installedPrerelease: false
      })
      expect(request).toHaveBeenCalledOnce()
    } finally { request.mockRestore(); store.close() }
  })

  it('cover exactly the allowlisted invoke channels, and register only those', () => {
    const store = openStore(':memory:', { homeDir: tmpdir() })
    try {
      const table = buildHandlers({ store } as unknown as Services, () => null)
      expect(Object.keys(table).sort()).toEqual([...INVOKE_CHANNELS].sort())
      registerHandlers(table, () => null)
      expect(handle.mock.calls.map((c) => c[0]).sort()).toEqual([...INVOKE_CHANNELS].sort())
    } finally {
      store.close()
    }
  })

  it('recovers interrupted workflows on the first global history request without repeating a step', async () => {
    const store = openStore(':memory:', { homeDir: tmpdir() })
    try {
      const repo = workflowRepository(store.db)
      const create = (name: string) => repo.start(repo.save({ name,
        steps: [{ id: 'review', kind: 'review', name: 'Check input' }] }), 'Original input')
      const stale = create('Order report')
      const waiting = create('Team review')
      repo.persist({ ...waiting, status: 'waiting' })
      const runAutomated = vi.fn()
      const api = buildHandlers({ store, bus: { emit: vi.fn() }, runtime: { runAutomated } } as unknown as Services, () => null)
      await api['activity:list']({ limit: 4 })
      expect(repo.run(stale.id).status).toBe('running')
      const page = await api['activity:list']({ includeWorkflowRuns: true, status: 'attention' })
      expect(page.records.find(row => row.id === stale.id)?.state).toBe('interrupted')
      expect(page.records.find(row => row.id === waiting.id)?.state).toBe('waiting')
      const working = create('In progress')
      const current = await api['activity:list']({ kind: 'workflow', status: 'active' })
      expect(current.records.map(row => row.id)).toEqual([working.id])
      expect(runAutomated).not.toHaveBeenCalled()
    } finally { store.close() }
  })

  it('pass errors to the renderer as plain messages', async () => {
    handle.mockClear()
    const failing = { store: { bots: { list: () => { throw new Error('boom') } } } } as unknown as Services
    const window = testWindow()
    registerHandlers(buildHandlers(failing, () => window), () => window)
    const listener = handle.mock.calls.find((c) => c[0] === 'bots:list')![1] as (e: unknown, req: unknown) => Promise<unknown>
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(listener({ sender: window.webContents, senderFrame: window.webContents.mainFrame }, undefined)).rejects.toThrow('boom')
    spy.mockRestore()
  })

  it('dispatches only for the current desktop window and its main frame', async () => {
    handle.mockClear()
    const list = vi.fn(() => [])
    const services = { store: { bots: { list } } } as unknown as Services
    let window: BrowserWindow | null = testWindow()
    const first = window.webContents
    const getWindow = () => window
    registerHandlers(buildHandlers(services, getWindow), getWindow)
    const listener = handle.mock.calls.find((c) => c[0] === 'bots:list')![1] as (event: unknown) => Promise<unknown>
    await expect(listener({ sender: first, senderFrame: first.mainFrame })).resolves.toEqual([])
    await expect(listener({ sender: first, senderFrame: {} })).rejects.toThrow(/faibots window/)
    await expect(listener({ sender: first, senderFrame: null })).rejects.toThrow(/faibots window/)
    window = testWindow()
    await expect(listener({ sender: first, senderFrame: first.mainFrame })).rejects.toThrow(/faibots window/)
    const next = window.webContents
    await expect(listener({ sender: next, senderFrame: next.mainFrame })).resolves.toEqual([])
    window = null
    await expect(listener({ sender: next, senderFrame: next.mainFrame })).rejects.toThrow(/faibots window/)
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('validate group member changes', () => {
    const conversations = new Map([
      ['g', { id: 'g', kind: 'group', botIds: ['a'], group: {} }],
      ['d', { id: 'd', kind: 'dm', botIds: ['a'] }]
    ])
    const services = {
      store: {
        conversations: { get: (id: string) => conversations.get(id), update: vi.fn((id: string) => conversations.get(id)) },
        bots: { get: (id: string) => (id === 'missing' ? undefined : { id }) }
      },
      runtime: { stop: vi.fn() },
      bus: { emit: vi.fn() }
    } as unknown as Services
    const update = buildHandlers(services, () => null)['conv:update']
    expect(() => update({ id: 'd', patch: { botIds: ['a', 'b'] } })).toThrow(/Only group/)
    expect(() => update({ id: 'g', patch: { botIds: ['a', 'missing'] } })).toThrow(/Bot not found/)
    expect(() => update({ id: 'g', patch: { botIds: Array.from({ length: 9 }, (_, i) => `b${i}`) } })).toThrow(/at most/)
    expect(() => update({ id: 'g', patch: { botIds: [] } })).toThrow(/at least one/)
    expect(() => update({ id: 'g', patch: { botIds: ['a', 'a'] } })).toThrow(/once/)
    update({ id: 'g', patch: { botIds: ['a', 'b'] } })
    expect(services.store.conversations.update).toHaveBeenCalledWith('g', { botIds: ['a', 'b'] })
    expect(services.runtime.stop).not.toHaveBeenCalled()
    update({ id: 'g', patch: { botIds: ['b'] } })
    expect(services.runtime.stop).toHaveBeenCalledWith('g')
  })
})

describe('journey handlers (M1b)', () => {
  let dir: string
  let store: PlatformStore
  let services: Services

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'faibots-journey-ipc-'))
    store = openStore(join(dir, 'test.db'), { homeDir: dir })
    services = {
      store,
      attachments: createAttachmentStore({ dataDir: dir }),
      bus: { emit: vi.fn() }
    } as unknown as Services
  })
  afterEach(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const journey = () =>
    buildHandlers(services, () => null) as unknown as {
      [C in keyof InvokeMap]: (req: InvokeMap[C]['req']) => InvokeMap[C]['res']
    }

  const note = (name: string, body: string | Buffer): string => {
    const path = join(dir, name)
    writeFileSync(path, body)
    return path
  }

  it('creates, lists and gets projects', () => {
    const created = journey()['projects:create']({ name: '  Launch  ', description: 'ship the app' })
    expect(created).toMatchObject({ name: 'Launch', description: 'ship the app' })
    expect(journey()['projects:list'](undefined)).toEqual([created])
    expect(journey()['projects:get']({ id: created.id })).toEqual(created)
    expect(() => journey()['projects:get']({ id: 'missing' })).toThrow(/Project not found/)
    expect(() => journey()['projects:create']({ name: '   ' })).toThrow(/needs a name/)
  })

  it('attaches picked notes through the snapshot service and lists them as sources', () => {
    const project = journey()['projects:create']({ name: 'Notes' })
    const sources = journey()['projects:attach-notes']({
      projectId: project.id,
      paths: [note('brief.md', '# brief'), note('notes.txt', 'raw')]
    })
    expect(sources.map((s) => s.name).sort()).toEqual(['brief.md', 'notes.txt'])
    expect(sources[0]).toMatchObject({ projectId: project.id, kind: 'md', sha256: sha('# brief') })
    // The sources are the same rows the store lists for the project.
    expect(journey()['projects:list-sources']({ projectId: project.id }).map((s) => s.id).sort()).toEqual(
      sources.map((s) => s.id).sort()
    )
    expect(() => journey()['projects:attach-notes']({ projectId: project.id, paths: [] })).toThrow(/at least one note/)
  })

  it('never selects an earlier private source after a later file fails, even after reopening', () => {
    const ipc = journey()
    const projectId = ipc['projects:create']({ name: 'Checklist' }).id
    const prior = ipc['projects:attach-notes']({ projectId, paths: [note('approved.md', 'Visible')] })
    const before = store.projectContent.library(projectId)
    const privateNote = note('unconfirmed.md', 'Do not include this in the project')
    vi.mocked(services.bus.emit).mockClear()
    const large = note('oversize.txt', Buffer.alloc(MAX_NOTE_BYTES + 1))
    expect(() => ipc['projects:attach-notes']({ projectId, paths: [privateNote, large] })).toThrow(/10 MB/)
    expect(services.bus.emit).not.toHaveBeenCalled()
    expect(ipc['projects:list-sources']({ projectId })).toEqual(prior)
    expect(store.projectContent.library(projectId)).toEqual(before)
    store.close()
    store = openStore(join(dir, 'test.db'), { homeDir: dir })
    services = { ...services, store }
    const reopened = journey()
    expect(reopened['projects:list-sources']({ projectId })).toEqual(prior)
    expect(store.projectContent.library(projectId)).toEqual(before)
    const retry = reopened['projects:attach-notes']({ projectId, paths: [privateNote, note('oversize.txt', 'Edited')] })
    expect(retry.map(source => source.name)).toEqual(['unconfirmed.md', 'oversize.txt'])
    expect(services.bus.emit).toHaveBeenCalledTimes(1)
    expect(services.bus.emit).toHaveBeenCalledWith('journey:changed', { projectId })
    expect(reopened['projects:list-sources']({ projectId })).toEqual([...prior, ...retry])
  })

  it('still returns a committed attachment when the window closes during notification', () => {
    const ipc = journey()
    const projectId = ipc['projects:create']({ name: 'Receipt' }).id
    vi.mocked(services.bus.emit).mockImplementationOnce(() => { throw new Error('window closed') })
    const added = ipc['projects:attach-notes']({ projectId, paths: [note('receipt.md', 'approved')] })
    expect(added).toHaveLength(1)
    expect(ipc['projects:list-sources']({ projectId })).toEqual(added)
  })

  it('surfaces note errors cleanly: wrong type, over 10 MB, unknown project', () => {
    const project = journey()['projects:create']({ name: 'P' })
    expect(() => journey()['projects:attach-notes']({ projectId: project.id, paths: [note('x.docx', 'nope')] })).toThrow(
      /Markdown \(.md\), plain text \(.txt\) or PDF/
    )
    expect(() =>
      journey()['projects:attach-notes']({ projectId: project.id, paths: [note('big.md', 'x'.repeat(MAX_NOTE_BYTES + 1))] })
    ).toThrow(/10 MB or smaller/)
    expect(() => journey()['projects:attach-notes']({ projectId: 'missing', paths: [note('a.md', 'a')] })).toThrow(
      /Project not found/
    )
    // Nothing was stored after any failed attach.
    expect(journey()['projects:list-sources']({ projectId: project.id })).toEqual([])
  })

  it('lists artifacts with their revisions and reviews, oldest first', () => {
    const project = journey()['projects:create']({ name: 'P' })
    const artifact = store.artifacts.create({ projectId: project.id, name: 'plan.md' })
    const r1 = store.artifacts.createRevision({ artifactId: artifact.id, sha256: sha('a') })
    const r2 = store.artifacts.createRevision({
      artifactId: artifact.id,
      sha256: sha('b'),
      provenance: { projectId: project.id, note: 'second pass' }
    })
    const decision = store.artifacts.addReview({ artifactRevisionId: r2.id, rubric: 'r', reviewer: 'user', decision: 'accepted' })
    expect(journey()['artifacts:list']({ projectId: project.id })).toEqual([
      { artifact, revisions: [{ ...r1, reviews: [] }, { ...r2, reviews: [decision] }] }
    ])
    expect(() => journey()['artifacts:list']({ projectId: 'missing' })).toThrow(/Project not found/)
  })

  it('starts a mission through the mission service and lists runs, validating the project', () => {
    const project = journey()['projects:create']({ name: 'P' })
    const run = { id: 'run-1', projectId: project.id, status: 'working', budgets: {}, startedAt: Date.now() }
    const missions = { start: vi.fn(() => run), runs: vi.fn(() => [run]) }
    const handlers = buildHandlers({ ...services, missions } as unknown as Services, () => null)
    expect(handlers['projects:start-mission']({ projectId: project.id })).toEqual(run)
    expect(missions.start).toHaveBeenCalledWith(project.id)
    expect(handlers['projects:list-runs']({ projectId: project.id })).toEqual([run])
    expect(missions.runs).toHaveBeenCalledWith(project.id, undefined)
    expect(() => handlers['projects:list-runs']({ projectId: 'missing' })).toThrow(/Project not found/)
  })
})
