import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Services } from '../contracts'
import { createAttachmentStore } from '../attachments/attachments'
import { pdfFixture } from '../attachments/testing/pdf-fixture'
import { createSnapshotService } from '../attachments/snapshots'
import { openStore, type PlatformStore } from '../store'
import { turnContextHandlers } from '../store/turn-context'
import { projectSessionHandlers } from './project-sessions'

let root: string, store: PlatformStore
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'faibots-session-'))
  store = openStore(join(root, 'fixture.db'), { homeDir: root })
  store.bots.create({ name: 'fai', isPrimary: true })
})
afterEach(() => {
  store.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

function fixture() {
  const a = store.projects.create({ name: 'Conference' })
  const b = store.projects.create({ name: 'Conference' })
  const attachments = createAttachmentStore({ dataDir: root })
  const complete = vi.fn(async () => 'The signed notice says Tuesday [notice.md r1 line 1].')
  let beforeRequest: (() => void) | undefined
  const providers = {
    resolve: () => ({ engine: 'native', provider: { id: 'fixture-provider' }, modelId: 'test' }),
    adapterFor: (_provider: unknown, check?: () => void) => {
      beforeRequest = check
      return { complete }
    }
  }
  const services = { dataDir: root, attachments, providers } as unknown as Services
  const handlers = projectSessionHandlers(services, store)
  const scope = (id: string) => handlers['session:project']({ projectId: id }).address
  const attach = (projectId: string, name: string, text: string | Buffer) => {
    const path = join(root, name)
    writeFileSync(path, text)
    return createSnapshotService({
      attachments,
      projects: store.projects,
      projectSources: store.projectSources
    }).attach(projectId, [path])[0]!
  }
  const start = (projectId: string) => handlers['session:open']({ ...scope(projectId), mode: 'fresh' }).session
  const ask = (projectId: string, sessionId: string, query: string, useModel = false) =>
    handlers['session:lookup']({
      ...scope(projectId),
      sessionId,
      query,
      useModel,
      requestId: randomUUID()
    })
  return { a, b, scope, attach, start, ask, complete, services, handlers, dispatch: () => beforeRequest?.() }
}

it('finds lines in selected PDF text, cites the original revision and explains unreadable scans', async () => {
  const { a, start, ask, attach, complete } = fixture()
  const source = attach(a.id, 'notice.pdf', pdfFixture('Venue: Cedar', 'Session: Wednesday'))
  attach(a.id, 'scan.pdf', pdfFixture(''))
  const session = start(a.id)
  const answer = await ask(a.id, session.id, 'Session')
  expect(answer.status).toBe('found')
  expect(answer.citations).toMatchObject([{ line: 3, excerpt: 'Session: Wednesday', source: { sourceId: source.id, sha256: source.sha256 } }])
  expect(answer.omissions).toHaveLength(1)
  expect(answer.omissions[0]).toMatch(/scan.pdf r1.*no readable text layer/)
  expect(complete).not.toHaveBeenCalled()
})

it('continues saved results after reopening the database; fresh and incompatible sessions never reuse private or external history', async () => {
  const { a, b, scope, start, ask, handlers, services, attach } = fixture()
  attach(a.id, 'notice.md', 'Door: North entrance')
  attach(b.id, 'notice-b.md', 'Door: East entrance')
  const first = start(a.id),
    other = start(b.id),
    main = store.bots.list()[0]!
  const dm = store.conversations.create({ kind: 'dm', botIds: [main.id], title: 'Private' })
  store.botContext.set({
    conversationId: dm.id,
    botId: main.id,
    summary: 'private material',
    lastSeenSeq: 12,
    summarizedUpToSeq: 12,
    engineSessionId: 'foreign-thread'
  })
  const answer = await ask(a.id, first.id, 'Door')
  expect(answer.citations[0]?.excerpt).toBe('Door: North entrance')
  expect(JSON.stringify(answer)).not.toMatch(/private material|foreign-thread|East entrance/)
  const target = scope(a.id)
  expect(() => handlers['session:open']({ ...target, sessionId: other.id, mode: 'continue' })).toThrow(
    /different project/
  )
  expect(() =>
    handlers['session:open']({ ...target, hostId: 'forged', sessionId: first.id, mode: 'continue' })
  ).toThrow(/host/)
  expect(() =>
    handlers['session:open']({ ...target, environmentId: 'forged', sessionId: first.id, mode: 'continue' })
  ).toThrow(/environment/)
  expect(() =>
    handlers['session:open']({ ...target, projectId: 'absent', sessionId: first.id, mode: 'continue' })
  ).toThrow(/Unknown project/)
  expect(handlers['session:open']({ ...target, mode: 'fresh' }).history).toEqual([])
  store.close()
  store = openStore(join(root, 'fixture.db'), { homeDir: root })
  const restart = projectSessionHandlers(services, store)
  expect(restart['session:project']({ projectId: a.id }).address).toEqual(target)
  expect(restart['session:open']({ ...target, sessionId: first.id, mode: 'continue' }).history[0]?.id).toBe(
    answer.id
  )
  store.bots.update(main.id, { model: { providerId: 'new-provider', modelId: 'different-engine' } })
  expect(() => restart['session:open']({ ...target, sessionId: first.id, mode: 'continue' })).toThrow(
    /model changed/
  )
  const fork = restart['session:open']({
    ...target,
    mode: 'fork',
    parentId: first.id,
    parentProjectId: a.id,
    answerIds: [answer.id]
  })
  expect(fork.history[0]).toMatchObject({ id: answer.id, ownerId: main.id, sessionId: first.id, projectId: a.id })
  expect(fork.session.id).not.toBe(first.id)
})

it('forks just selected, currently granted results and never moves ownership or old engine checkpoint', async () => {
  const { a, b, scope, start, ask, handlers, attach } = fixture()
  const one = attach(a.id, 'notice.md', 'Door: North entrance\nTime: Noon')
  const item = store.projectContent.pin(a.id, one.id).itemId
  const first = start(a.id)
  const [door, time] = await Promise.all([ask(a.id, first.id, 'Door'), ask(a.id, first.id, 'Time')])
  const fork = {
    ...scope(b.id),
    mode: 'fork' as const,
    parentId: first.id,
    parentProjectId: a.id,
    answerIds: [time.id]
  }
  expect(() => handlers['session:open'](fork)).toThrow(/selection/)
  store.projectContent.share(a.id, item, b.id)
  expect(() => handlers['session:open'](fork)).toThrow(/selection/)
  store.projectContent.select(b.id, item, true)
  const result = handlers['session:open'](fork)
  expect(result.history.map((r) => r.id)).toEqual([time.id])
  expect(result.history[0]?.projectId).toBe(a.id)
  expect(result.session.projectId).toBe(b.id)
  expect(result.session.parentId).toBe(first.id)
  expect(JSON.stringify(result.history)).not.toContain(door.id)
  expect(() => handlers['session:open']({ ...fork, answerIds: [randomUUID()] })).toThrow(/parent session/)
  store.projectContent.select(a.id,item,false)
  expect(handlers['session:history']({...scope(b.id),sessionId:result.session.id})).toEqual({history:[],omittedHistory:1})
  store.projectContent.select(a.id,item,true)
  store.projectContent.revoke(a.id, item, b.id)
  expect(() =>
    handlers['session:open']({ ...scope(b.id), mode: 'continue', sessionId: result.session.id })
  ).toThrow(/permissions changed/)
  expect(handlers['session:history']({ ...scope(b.id), sessionId: result.session.id })).toEqual({
    history: [],
    omittedHistory: 1
  })
})

it('stops a model retry when only the originating project of a fork withdraws an earlier answer', async () => {
  const { a, b, scope, attach, start, ask, handlers, complete, dispatch } = fixture()
  const source = attach(a.id, 'earlier.md', 'Venue: Cedar')
  const item = store.projectContent.pin(a.id, source.id).itemId
  const prior = await ask(a.id, start(a.id).id, 'Venue')
  store.projectContent.share(a.id, item, b.id)
  store.projectContent.select(b.id, item, true)
  attach(b.id, 'new.md', 'Weather: Sunny')
  const { session } = handlers['session:open']({
    ...scope(b.id), mode: 'fork', parentProjectId: a.id, parentId: prior.sessionId, answerIds: [prior.id]
  })
  const deliveries: string[] = []
  complete.mockImplementationOnce(async () => {
    dispatch()
    deliveries.push('first request')
    await Promise.resolve()
    store.projectContent.select(a.id, item, false)
    dispatch()
    deliveries.push('retry')
    return 'Late answer'
  })
  await expect(ask(b.id, session.id, 'Weather', true)).rejects.toThrow(/selection/)
  expect(deliveries).toEqual(['first request'])
  expect(store.db.prepare('select id from project_answers').all()).toEqual([{ id: prior.id }])
})

it.each([false, true])('keeps revoked fork history out of later summaries across restarts (legacy %s)', async legacy => {
  const { a, b, scope, start, ask, handlers, services, attach, complete } = fixture()
  const c = store.projects.create({ name: 'Final' })
  const source = attach(a.id, 'earlier.md', 'Office: North')
  const item = store.projectContent.pin(a.id, source.id).itemId
  for (const project of [b, c]) {
    store.projectContent.share(a.id, item, project.id)
    store.projectContent.select(project.id, item, true)
  }
  const fork = (target: string, from: { id: string; projectId: string; sessionId: string }) =>
    handlers['session:open']({ ...scope(target), mode: 'fork', parentId: from.sessionId,
      parentProjectId: from.projectId, answerIds: [from.id] }).session
  const marker = 'confidential original question'
  const first = await ask(a.id, start(a.id).id, 'Office ' + marker)
  complete.mockResolvedValue(marker)
  const second = await ask(b.id, fork(b.id, first).id, 'Office', true)
  expect(JSON.stringify(complete.mock.calls.at(-1))).toContain(marker)
  const last = fork(c.id, second)
  const third = await ask(c.id, last.id, 'Office', true)
  expect(third.modelReply).toBe(marker)
  if (legacy) store.db.exec("update project_answers set payload=json_remove(payload, '$.summaryInputs')")
  const address = scope(c.id)
  store.close()
  store = openStore(join(root, 'fixture.db'), { homeDir: root })
  const restart = projectSessionHandlers(services, store)
  const history = () => restart['session:history']({ ...address, sessionId: last.id })
  const reads = vi.spyOn(services.attachments, 'read')
  expect(history().history).toHaveLength(2)
  expect(reads).toHaveBeenCalledOnce()
  expect(JSON.stringify(history())).not.toContain('summaryInputs')
  expect(reads).toHaveBeenCalledTimes(2)
  store.projectContent.select(a.id, item, false)
  expect(history()).toEqual({ history: [], omittedHistory: 2 })
  complete.mockResolvedValue('New evidence only')
  const fresh = await restart['session:lookup']({ ...address, sessionId: last.id,
    requestId: randomUUID(), query: 'Office', useModel: true })
  expect(JSON.stringify(complete.mock.calls.at(-1))).not.toContain(marker)
  expect(history().history).toEqual([fresh])
  store.projectContent.select(a.id, item, true)
  expect(history().history).toHaveLength(3)
})

it('links conflicting local source lines and detects missing bytes, a stale revision, and private sources', async () => {
  const { a, b, scope, start, ask, handlers, attach, complete } = fixture()
  const first = attach(a.id, 'schedule.md', 'Deadline: Tuesday')
  const second = attach(a.id, 'announcement.md', 'Deadline: Friday')
  attach(b.id, 'private.md', 'Deadline: Monday')
  const s = start(a.id)
  const found = await ask(a.id, s.id, 'What is the deadline?', true)
  expect(found.status).toBe('conflict')
  expect(found.citations.map((c) => [c.source.revision, c.line, c.source.sha256])).toEqual([
    [1, 1, first.sha256],
    [1, 1, second.sha256]
  ])
  expect(found.conflicts[0]).toMatch(/tuesday.*friday/)
  expect(found.graph).toBe('local')
  expect(found.relationships).toEqual([{field:'deadline',values:[{value:'tuesday',citationIndexes:[0]},{value:'friday',citationIndexes:[1]}]}])
  expect(JSON.stringify(found)).not.toContain('Monday')
  expect(complete).not.toHaveBeenCalled()
  const copy = join(root, 'attachments', first.sha256.slice(0, 16) + '-' + first.name)
  writeFileSync(copy, 'stale bytes')
  const again = await ask(a.id, s.id, 'Deadline')
  expect(again.citations.map((c) => c.excerpt)).toEqual(['Deadline: Friday'])
  expect(again.relationships).toEqual([])
  expect(again.omissions[0]).toMatch(/schedule.md.*could not be verified/)
  expect(await ask(a.id, s.id, 'Nonexistent')).toMatchObject({ status: 'unavailable', citations: [] })
  expect(handlers['session:history']({ ...scope(a.id), sessionId: s.id }).omittedHistory).toBeGreaterThan(0)
  const current = store.projectContent.pin(a.id, first.id)
  store.projectContent.select(a.id, current.itemId, false)
  expect(() => handlers['session:open']({ ...scope(a.id), sessionId: s.id, mode: 'continue' })).toThrow(
    /source revisions or permissions changed/
  )
})

it('returns scoped project turn metadata and withholds a stale, deselected or revoked revision', async () => {
  const { a, b, scope, attach, ask, start, handlers, services } = fixture()
  const source = attach(a.id, 'turn-private-note.md', 'Handoff time: noon.')
  const selected = store.projectContent.pin(a.id, source.id)
  const session = start(a.id)
  const get = turnContextHandlers(services, store)['context:turns']
  const anchor = { ...scope(a.id), kind: 'project' as const, sessionId: session.id }
  const lookup = await ask(a.id, session.id, 'What is the handoff time?')
  const model = await ask(a.id, session.id, 'Handoff', true)
  const read = () => get({ scope: anchor, turnId: model.id }).turns[0]!
  expect(get({ scope: anchor, turnId: lookup.id }).turns[0]).toMatchObject({ engine:'local-search', tools:[] })
  expect(read()).toMatchObject({ id:model.id, route:'project', engine:'native', providerId:'fixture-provider', modelId:'test',
    botId:session.ownerId, scopeId:session.id, sources:[{kind:'project', ...selected}], tools:[] })
  const fork = handlers['session:open']({ ...scope(a.id), mode:'fork', parentId:session.id, parentProjectId:a.id, answerIds:[model.id] })
  expect(get({ scope:{ ...anchor, sessionId:fork.session.id }, turnId:model.id }).turns).toEqual([])
  for (const wrong of [{projectId:b.id}, {hostId:'other-host'}, {environmentId:'other-environment'}])
    expect(() => get({scope:{ ...anchor,...wrong }})).toThrow()
  const payload = JSON.stringify(store.db.prepare('select payload from turn_context_receipts').all())
  for (const privateValue of ['noon', 'turn-private-note.md', 'What is the handoff time?', root])
    expect(payload).not.toContain(privateValue)
  const path = join(root, 'attachments', source.sha256.slice(0, 16)+'-'+source.name)
  writeFileSync(path, 'Different file bytes and size.')
  expect(read().sources).toEqual([{kind:'withheld'}])
  writeFileSync(path, 'Handoff time: noon.')
  expect(read().sources[0]).toEqual({kind:'project', ...selected})
  store.projectContent.select(a.id, selected.itemId, false)
  expect(read().sources).toEqual([{kind:'withheld'}])
  store.projectContent.select(a.id, selected.itemId, true)
  store.projectContent.revoke(a.id, selected.itemId)
  expect(read().sources).toEqual([{kind:'withheld'}])
})

it('asks only the configured native model when requested and rechecks access before delivering its response', async () => {
  const { a, scope, start, ask, handlers, attach, complete } = fixture()
  const source = attach(a.id, 'notice.md', 'Day: Tuesday'),
    s = start(a.id)
  const receipt = await ask(a.id, s.id, 'Day', true)
  expect(complete).toHaveBeenCalledOnce()
  expect(receipt.modelReply).toContain('Tuesday')
  const req = { ...scope(a.id), sessionId: s.id, query: 'Day', useModel: true, requestId: randomUUID() }
  const item = store.projectContent.pin(a.id, source.id).itemId
  complete.mockImplementationOnce(async () => {
    store.projectContent.revoke(a.id, item)
    return 'Withheld'
  })
  await expect(handlers['session:lookup'](req)).rejects.toThrow(/permissions changed/)
  expect(store.db.prepare('select 1 from project_answers where id=?').get(req.requestId)).toBeUndefined()
})
