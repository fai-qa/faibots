import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { createAttachmentStore, safeFileName } from '../attachments/attachments'
import { createMeetingService } from './service'
import type { ProviderService, SecretVault, Services } from '../contracts'
import { projectContentHandlers } from '../ipc/project-content'
import { readPageEvidence } from '../store/page-evidence'
import { meetingPages } from './pages'
import { transcribeAudio } from './transcription'
import type { ProviderConfig } from '@shared/domain'
import { createProviderService } from '../providers/provider-service'
import type { ModelAdapter } from '../providers/types'

describe('local meetings', () => {
  let directory: string, store: PlatformStore, service: ReturnType<typeof createMeetingService>
  let deps: Parameters<typeof createMeetingService>[0], botId: string, providerId: string
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'faibots-meeting-test-'))
    store = openStore(join(directory, 'test.db'), { homeDir: directory })
    botId = store.bots.create({ name: 'Note taker' }).id
    providerId = store.providers.save({ kind: 'openai-compatible', label: 'Fixture', baseUrl: 'http://127.0.0.1:9999/v1', enabled: true, hasApiKey: false, defaultModelId: 'fixture' }).id
    deps = { store, dataDir: directory, bus: fakeBus(), attachments: createAttachmentStore({ dataDir: directory }),
      providers: {} as ProviderService, secrets: { getProviderKey: () => undefined } as unknown as SecretVault }
    service = createMeetingService(deps, { transcribe: async () => 'Sam will send the agenda.', summarize: async () => 'Sam: send the agenda.' })
  })
  afterEach(() => { service.shutdown(); store.close(); rmSync(directory, { recursive: true, force: true }) })
  const start = () => service.start({ botId, title: 'Planning call', input: 'both', mimeType: 'audio/webm;codecs=opus', consent: true })
  const record = () => { const m = start(); service.append({ id: m.id, sequence: 0, bytes: new Uint8Array([1, 2, 3]) }); return service.stop(m.id) }

  it('requires consent, validates capture metadata, and serializes one recording', () => {
    expect(() => service.start({ botId, title: 'Call', input: 'both', mimeType: 'audio/webm', consent: false })).toThrow(/agreed/)
    const meeting = start(); expect(() => start()).toThrow(/active/)
    expect(() => service.append({ id: meeting.id, sequence: 1, bytes: new Uint8Array([1]) })).toThrow(/order/)
    const req = { id: meeting.id, sequence: 0, bytes: new Uint8Array([1, 2]) }
    service.append(req); expect(service.append(req).chunks).toBe(1)
    expect(() => service.append({ ...req, bytes: new Uint8Array([4]) })).toThrow(/differs/)
    service.stop(meeting.id)
    expect(() => service.append({ ...req, sequence: 1 })).toThrow(/stopped/)
  })
  it('preserves audio on restart and never calls a provider automatically', () => {
    const meeting = start(); service.append({ id: meeting.id, sequence: 0, bytes: new Uint8Array([1, 2, 3]) })
    const spy = vi.fn()
    service = createMeetingService(deps, { transcribe: spy }); service.recover()
    expect(service.list(botId)[0]).toMatchObject({ state: 'interrupted', bytes: 3, chunks: 1 })
    expect(spy).not.toHaveBeenCalled()
  })
  it('creates transcript revisions and invalidates old reviews', async () => {
    const meeting = record()
    expect(() => service.transcribe({ id: meeting.id, providerId, model: 'fixture', consent: false })).toThrow(/Confirm/)
    const transcribed = await service.transcribe({ id: meeting.id, providerId, model: 'fixture', consent: true })
    expect(transcribed.transcripts[0]).toMatchObject({ revision: 1, source: 'provider' })
    await service.summarize(meeting.id)
    service.review(meeting.id, 'Sam: send the agenda.', 1)
    service.saveTranscript(meeting.id, 'Pat will send the agenda.')
    expect(service.list(botId)[0]?.reviewedRevision).toBeUndefined()
    expect(() => service.review(meeting.id, 'Old notes', 1)).toThrow(/changed/)
    expect(service.list(botId)[0]?.transcripts).toHaveLength(2)
  })

  function summaryRuntime() {
    const providers = createProviderService({ store, bus: deps.bus, secrets: { getProviderKey: () => undefined, setProviderKey: () => {} } })
    const complete = vi.fn(async () => 'Sam: send the agenda.')
    const adapter = vi.spyOn(providers, 'adapterFor').mockReturnValue({ complete } as unknown as ModelAdapter)
    deps.providers = providers
    service = createMeetingService(deps)
    return { complete, adapter }
  }

  it('uses an explicit direct summary model without changing the bot’s subscription chat route', async () => {
    const subscription = store.providers.save({ kind: 'codex', label: 'Codex', enabled: true, hasApiKey: false, defaultModelId: 'default' })
    store.bots.update(botId, { model: { providerId: subscription.id, modelId: '' } })
    const meeting = record(); service.saveTranscript(meeting.id, 'Sam will send the agenda.')
    const { complete, adapter } = summaryRuntime()
    const result = await service.summarize(meeting.id, { providerId, modelId: 'summary-model' })
    expect(result).toMatchObject({ state: 'ready', summary: 'Sam: send the agenda.' })
    expect(adapter.mock.calls[0]![0].id).toBe(providerId)
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ modelId: 'summary-model', prompt: 'Sam will send the agenda.', maxTokens: 2000 }))
    expect(store.bots.get(botId)!.model).toEqual({ providerId: subscription.id, modelId: '' })
    expect(result.reviewedRevision).toBeUndefined()
  })

  it.each(['codex', 'claude-code'] as const)('rejects a %s summary before changing saved meeting state', kind => {
    const provider = store.providers.save({ kind, label: 'Subscription', enabled: true, hasApiKey: false, defaultModelId: 'default' })
    store.bots.update(botId, { model: { providerId: provider.id, modelId: '' } })
    const meeting = record(); service.saveTranscript(meeting.id, 'Checked transcript.')
    service.review(meeting.id, 'Previous reviewed summary.', 1)
    const before = service.list(botId)[0]!
    const { adapter } = summaryRuntime()
    expect(() => service.summarize(meeting.id)).toThrow(/Choose a direct model provider/)
    expect(service.list(botId)[0]).toEqual(before)
    expect(adapter).not.toHaveBeenCalled()
  })

  it('keeps manual review usable when a selected summary provider is missing, disabled or unconfigured', () => {
    const meeting = record(); service.saveTranscript(meeting.id, 'Checked transcript.')
    const { adapter } = summaryRuntime()
    const before = service.list(botId)[0]
    expect(() => service.summarize(meeting.id, { providerId: 'missing', modelId: '' })).toThrow(/removed/)
    const provider = store.providers.get(providerId)!
    store.providers.save({ ...provider, enabled: false })
    expect(() => service.summarize(meeting.id, { providerId, modelId: '' })).toThrow(/turned off/)
    store.providers.save({ ...provider, defaultModelId: '' })
    expect(() => service.summarize(meeting.id, { providerId, modelId: '' })).toThrow(/Choose a model/)
    expect(service.list(botId)[0]).toEqual(before)
    expect(adapter).not.toHaveBeenCalled()
    expect(service.review(meeting.id, 'Written by the owner.', 1).summary).toBe('Written by the owner.')
  })

  it('uses the configured native chat model by default and ignores a late cancelled summary', async () => {
    store.bots.update(botId, { model: { providerId, modelId: '' } })
    const meeting = record(); service.saveTranscript(meeting.id, 'Original transcript.')
    const { complete } = summaryRuntime()
    let release!: (value: string) => void
    complete.mockImplementation(() => new Promise(resolve => { release = resolve }))
    const pending = service.summarize(meeting.id)
    expect(complete).toHaveBeenCalledWith(expect.objectContaining({ modelId: 'fixture' }))
    service.cancel(meeting.id)
    service.saveTranscript(meeting.id, 'New transcript.')
    service.review(meeting.id, 'New manual summary.', 2)
    release('Late summary.')
    await expect(pending).rejects.toThrow(/cancelled/)
    expect(service.list(botId)[0]).toMatchObject({ summary: 'New manual summary.', reviewedRevision: 2 })
  })
  it('cancels a late transcription without overwriting a subsequent manual revision', async () => {
    let release!: (value: string) => void
    service = createMeetingService(deps, { transcribe: () => new Promise(resolve => { release = resolve }) })
    const meeting = record()
    const pending = service.transcribe({ id: meeting.id, providerId, model: 'fixture', consent: true })
    service.cancel(meeting.id)
    service.saveTranscript(meeting.id, 'Manually checked text.')
    release('Late provider text')
    await expect(pending).rejects.toThrow(/cancelled/)
    expect(service.list(botId)[0]?.transcripts.at(-1)?.text).toBe('Manually checked text.')
  })
  it('keeps audio and a useful state on provider failure without persisting provider errors', async () => {
    service = createMeetingService(deps, { transcribe: async () => { throw new Error('private transport detail') } })
    const meeting = record()
    await expect(service.transcribe({ id: meeting.id, providerId, model: 'fixture', consent: true })).rejects.toThrow()
    const current = service.list(botId)[0]!
    expect(current).toMatchObject({ state: 'error', bytes: 3 })
    expect(current.error).not.toContain('private')
  })
  it('refuses tampered audio before sending it to a provider', async () => {
    const spy = vi.fn(), meeting = record()
    service = createMeetingService(deps, { transcribe: spy })
    store.db.prepare('update meeting_chunks set sha256=? where meeting_id=?').run('0'.repeat(64), meeting.id)
    await expect(service.transcribe({ id: meeting.id, providerId, model: 'fixture', consent: true })).rejects.toThrow(/integrity/)
    expect(spy).not.toHaveBeenCalled()
  })
  it('saves a reviewed Page with source provenance, isolates projects, and retains it after audio deletion', async () => {
    const project = store.projects.create({ name: 'Planning' }), other = store.projects.create({ name: 'Other' })
    const meeting = record()
    const review = { projectName: project.name, revision: 1, summary: 'Sam: send the agenda.' }
    service.saveTranscript(meeting.id, 'Sam will send the agenda.')
    expect(() => service.saveProject(meeting.id, project.id, review)).toThrow(/Review/)
    service.review(meeting.id, 'Sam: send the agenda.', 1)
    const saved = service.saveProject(meeting.id, project.id, review)
    expect(service.saveProject(meeting.id, project.id, review)).toEqual(saved)
    const page = readPageEvidence(store, deps, project.id, saved.pageId)
    expect(page.body).toContain('Sam: send the agenda.')
    expect(page.sources).toHaveLength(1)
    expect(() => readPageEvidence(store, deps, other.id, saved.pageId)).toThrow(/accepted/)
    expect(meetingPages(store).list(project.id)).toHaveLength(1)
    service.review(meeting.id, 'Updated reviewed summary for Sam.', 1)
    const updated = service.saveProject(meeting.id, project.id, { ...review, summary: 'Updated reviewed summary for Sam.' })
    expect(updated.pageId).not.toBe(saved.pageId)
    expect(meetingPages(store).list(project.id)).toHaveLength(2)
    service.deleteAudio(meeting.id); expect(service.list(botId)[0]?.bytes).toBe(0)
    service.delete(meeting.id)
    expect(readPageEvidence(store, deps, project.id, saved.pageId).sha256).toBe(page.sha256)
    store.projectContent.revoke(project.id, page.sources[0]!.itemId)
    expect(() => readPageEvidence(store, deps, project.id, saved.pageId)).toThrow()
  })

  it('rejects unseen changes before creating or reusing a selected source and Page', () => {
    const project = store.projects.create({ name: 'Quarterly' })
    const { id } = record()
    service.saveTranscript(id, 'A private discussion')
    service.review(id, 'Reviewed', 1)
    const first = { projectName: project.name, revision: 1, summary: 'Reviewed' }
    service.review(id, 'Different summary', 1)
    expect(() => service.saveProject(id, project.id, first)).toThrow(/changed/)
    expect(() => service.saveProject(id, project.id, undefined as never)).toThrow(/changed/)
    service.saveTranscript(id, 'A replacement')
    service.review(id, first.summary, 2)
    expect(() => service.saveProject(id, project.id, first)).toThrow(/changed/)
    store.projects.update(project.id, { name: 'Renamed' })
    expect(() => service.saveProject(id, project.id, { ...first, revision: 2 })).toThrow(/changed/)
    expect(store.projectContent.library(project.id)).toEqual([])
    expect(meetingPages(store).list(project.id)).toEqual([])
    const current = { ...first, revision: 2, projectName: 'Renamed' }
    const page = service.saveProject(id, project.id, current)
    expect(service.saveProject(id, project.id, current)).toEqual(page)
    expect(store.projectContent.library(project.id)).toMatchObject([{ selected: true }])
    const { itemId } = store.projectContent.library(project.id)[0]!
    store.projectContent.select(project.id, itemId, false)
    expect(service.saveProject(id, project.id, current)).toEqual(page)
    expect(store.projectContent.library(project.id)).toMatchObject([{ selected: false }])
    expect(meetingPages(store).list(project.id)).toHaveLength(1)
    service.review(id, 'Replacement review', 2)
    expect(() => service.saveProject(id, project.id, current)).toThrow(/changed/)
    expect(meetingPages(store).list(project.id)).toHaveLength(1)
  })

  it('checks transcript snapshot bytes for direct Page reads, including changed and missing files', () => {
    const project = store.projects.create({ name: 'Snapshot verification' }), meeting = record()
    const review = { projectName: project.name, revision: 1, summary: 'Sam: send the agenda.' }
    service.saveTranscript(meeting.id, 'Sam will send the agenda.')
    service.review(meeting.id, 'Sam: send the agenda.', 1)
    const saved = service.saveProject(meeting.id, project.id, review)
    const handlers = projectContentHandlers(deps as unknown as Services, store)
    const request = { projectId: project.id, pageId: saved.pageId }
    expect(handlers['content:read-page'](request).body).toContain('Sam: send the agenda.')
    const source = store.projectSources.listByProject(project.id)[0]!
    const path = join(directory, 'attachments', `${source.sha256.slice(0, 16)}-${safeFileName(source.name)}`)
    const original = readFileSync(path)
    const changed = Buffer.from(original); changed[changed.length - 1] = changed[changed.length - 1]! ^ 1
    writeFileSync(path, changed)
    expect(() => handlers['content:read-page'](request)).toThrow(/snapshot no longer matches/)
    expect(() => service.saveProject(meeting.id, project.id, review)).toThrow(/snapshot no longer matches/)
    writeFileSync(path, original)
    expect(handlers['content:read-page'](request).body).toContain('Sam: send the agenda.')
    expect(service.saveProject(meeting.id, project.id, review)).toEqual(saved)
    unlinkSync(path)
    expect(() => handlers['content:read-page'](request)).toThrow()
    expect(() => service.saveProject(meeting.id, project.id, review)).toThrow()
  })
})

describe('transcription adapter', () => {
  const provider: ProviderConfig = { id: 'fixture', kind: 'openai-compatible', label: 'Local', baseUrl: 'http://127.0.0.1:9999/v1', hasApiKey: false, enabled: true, defaultModelId: '', createdAt: 0, updatedAt: 0 }
  const input = { provider, model: 'speech', audio: Buffer.from([1, 2, 3]), mimeType: 'audio/webm', signal: new AbortController().signal }
  it('sends multipart audio only to the selected endpoint, without following redirects', async () => {
    const transport = vi.fn(async () => new Response(JSON.stringify({ text: 'Checked transcript' })))
    expect(await transcribeAudio(input, transport as typeof fetch)).toBe('Checked transcript')
    const [url, options] = transport.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:9999/v1/audio/transcriptions')
    expect(options.redirect).toBe('error')
    expect((options.body as FormData).get('model')).toBe('speech')
  })
  it('rejects unsupported routes, insecure remote endpoints and malformed responses', async () => {
    const transport = vi.fn(async () => new Response('{}')) as typeof fetch
    await expect(transcribeAudio({ ...input, provider: { ...provider, baseUrl: 'http://example.test/v1' } }, transport)).rejects.toThrow(/HTTPS/)
    await expect(transcribeAudio({ ...input, provider: { ...provider, kind: 'codex' } }, transport)).rejects.toThrow(/compatible/)
    await expect(transcribeAudio(input, transport)).rejects.toThrow(/usable/)
  })
})
