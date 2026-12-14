import { linkSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { CSV_BYTES, type ImportMapping } from '@shared/dashboard-csv'
import { openDatabase, type Db } from '../store/db'
import { fakeBus } from '../store/test-helpers'
import { dashboardHandlers } from './dashboard'
import { linkedCsvHandlers } from './linked-csv'
import { reportHandlers } from './reports'

const original = 'Week,Market,Planned,Delivered\nOne,Doha,40,38\nOne,Oslo,900,880\nTwo,Doha,48,46\nOne,Doha,2,2'
const mapping: ImportMapping = { category: 0, values: [2,3], aggregation: 'sum', decimalMark: 'point',
  filters: [{ column: 1, operation: 'equal', value: 'Doha' }] }
let dir: string, file: string, db: Db
const bus = fakeBus()
const choose = () => Promise.resolve(file)
const linked = () => linkedCsvHandlers(db, bus, choose)
const request = (token: string) => ({ token, title: 'Planned and delivered', mapping, unit: 'deliveries', includeFilterValues: false })
async function create(handlers = linked()) {
  const preview = await handlers['dashboard:choose-csv'](undefined)
  expect(preview?.text).toBe(original)
  expect(JSON.stringify(preview)).not.toContain(dir)
  return handlers['dashboard:add-linked'](request(preview!.token))
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'faibots-linked-csv-'))
  file = join(dir, 'weekly.csv')
  writeFileSync(file, original)
  db = openDatabase(join(dir, 'workspace.db'))
  bus.events.length = 0
})
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) })

it('reopens the link and refreshes the approved mapping by header while retaining category order, private filter values and immutable reports', async () => {
  const first = await create()
  expect(first.content).toMatchObject({ unit: 'deliveries', points: [{ label: 'One', value: 42 }, { label: 'Two', value: 48 }],
    series: [{ name: 'Delivered', values: [40,46] }], importInfo: { matchedRows: 3 } })
  expect(JSON.stringify(first)).not.toContain('Doha')
  expect(first.linkedSource?.filename).toBe('weekly.csv')
  const report = reportHandlers(db, bus)['reports:publish']({ requestId: '5e83c275-4ae3-41d0-a9c8-755ed06eb467', title: 'Original report', summary: '',
    cards: [{ id: first.id, updatedAt: first.updatedAt }] })
  db.close()
  db = openDatabase(join(dir, 'workspace.db'))
  const handlers = linkedCsvHandlers(db, bus, () => { throw Error('Refresh prompted for a file') })
  const board = dashboardHandlers(db,bus)
  expect(board['dashboard:list']().find(card => card.id === first.id)).toEqual(first)
  // Editors often atomically replace files. Both header order and source row order may change.
  const replacement = join(dir,'next.csv')
  writeFileSync(replacement, 'Unused,Delivered,Market,Week,Planned\nx,50,Doha,Two,52\nx,700,Oslo,Zero,800\nx,42,Doha,One,43\nx,4,Doha,Three,5')
  renameSync(replacement, file)
  const result = await handlers['dashboard:refresh-linked']({ id:first.id, updatedAt:first.updatedAt })
  expect(result.status).toBe('updated')
  expect(result.card?.content).toMatchObject({ unit:'deliveries', points:[{label:'One',value:43},{label:'Two',value:52},{label:'Three',value:5}],
    series:[{name:'Delivered',values:[42,50,4]}], importInfo:{matchedRows:3} })
  expect(result.card!.updatedAt).toBeGreaterThan(first.updatedAt)
  expect(JSON.stringify(result)).not.toContain('Doha')
  expect(JSON.stringify(result)).not.toContain(dir)
  expect(reportHandlers(db,bus)['reports:get']({id:report.id})?.cards[0]?.content).toEqual(first.content)
  expect((await handlers['dashboard:refresh-linked']({id:first.id,updatedAt:first.updatedAt})).status).toBe('stale')
  const newer = {id:first.id,updatedAt:result.card!.updatedAt}
  bus.events.length = 0
  const identical = await handlers['dashboard:refresh-linked'](newer)
  expect(identical.status).toBe('unchanged')
  expect(identical.card?.updatedAt).toBe(newer.updatedAt)
  expect(bus.events).toEqual([])
  expect(() => board['dashboard:edit']({id:first.id,fields:{title:'Replace',content:{kind:'note',text:'Oops'}}})).toThrow('Refresh this linked chart')
  board['dashboard:layout']({id:first.id,action:'remove'})
  expect((await handlers['dashboard:refresh-linked'](newer)).status).toBe('stale')
  expect(db.prepare('select * from dashboard_csv_sources').all()).toEqual([])
})

it('retains the previous chart through missing, invalid, oversized or mismatched sources and clears the failure after recovery', async () => {
  const handlers = linked(), first = await create(handlers), ref = {id:first.id,updatedAt:first.updatedAt}
  unlinkSync(file)
  const fail = await handlers['dashboard:refresh-linked'](ref)
  expect(fail.status).toBe('failed')
  expect(fail.message).toContain('could not be found')
  expect(fail.card?.content).toEqual(first.content)
  expect(fail.card?.linkedSource?.lastSuccessfulAt).toBe(first.linkedSource?.lastSuccessfulAt)
  const previousEvents = bus.events.length
  const repeated = await handlers['dashboard:refresh-linked'](ref)
  expect(repeated.card?.linkedSource).toEqual(fail.card?.linkedSource)
  expect(bus.events.length).toBe(previousEvents)
  for (const [bytes, message] of [[Buffer.from([0xff]), 'UTF-8'],[Buffer.alloc(CSV_BYTES+1),'1 MiB'],
    ['Week,Market,Orders\nOne,Doha,1','missing'], ['Week,Market,Planned,Delivered\nOne,Oslo,1,2','No rows match']] as const) {
    writeFileSync(file,bytes)
    const result = await handlers['dashboard:refresh-linked'](ref)
    expect(result).toMatchObject({status:'failed',card:{updatedAt:first.updatedAt,content:first.content,linkedSource:{error:expect.stringContaining(message)}}})
    expect(JSON.stringify(result)).not.toContain(dir)
  }
  writeFileSync(file,original)
  const restored = await handlers['dashboard:refresh-linked'](ref)
  expect(restored.status).toBe('unchanged')
  expect(restored.card?.linkedSource?.error).toBeUndefined()
})

it('keeps the last valid figures if a refresh would round away a cent and recomputes coverage on recovery', async () => {
  const handlers = linked(), first = await create(handlers)
  const ref = { id: first.id, updatedAt: first.updatedAt }
  writeFileSync(file, 'Week,Market,Planned,Delivered\nOne,Doha,1e15,5\nOne,Doha,0.01,')
  const failure = await handlers['dashboard:refresh-linked'](ref)
  expect(failure).toMatchObject({ status: 'failed', message: expect.stringContaining('precision'), card: { ...ref, content: first.content } })
  writeFileSync(file, 'Delivered,Market,Week,Planned\n0,Doha,One,12\n,Doha,One,3\n4,Oslo,One,80')
  const updated = await handlers['dashboard:refresh-linked'](ref)
  expect(updated).toMatchObject({ status: 'updated', card: { content: {
    importInfo: { matchedRows: 2, inputRows: 3, observations: [2, 1] },
    points: [{ label: 'One', value: 15 }], series: [{ name: 'Delivered', values: [0] }]
  } } })
  expect(updated.card?.linkedSource?.error).toBeUndefined()
  expect(JSON.stringify(updated.card)).not.toMatch(/Doha|Oslo/)
})

it('adds counts once to an older link without rewriting prior snapshots', async () => {
  const handlers = linked(), first = await create(handlers)
  const ref = { id: first.id, updatedAt: first.updatedAt }
  const reports = reportHandlers(db, bus)
  db.prepare("update dashboard_cards set content=json_remove(content,'$.importInfo.observations') where id=?").run(first.id)
  const saved = reports['reports:publish']({ requestId: crypto.randomUUID(), title: 'Before refresh', summary: '', cards: [ref] })
  const updated = await handlers['dashboard:refresh-linked'](ref)
  expect(updated).toMatchObject({ status: 'updated', card: { content: { importInfo: { observations: [3, 3] } } } })
  expect((await handlers['dashboard:refresh-linked']({ ...ref, updatedAt: updated.card!.updatedAt })).status).toBe('unchanged')
  expect(JSON.stringify(reports['reports:get']({ id: saved.id }))).not.toContain('observations')
})

it('requires review of the last saved values if a refresh failed even without a change to the revision', async () => {
  const handlers = linked(), first = await create(handlers)
  const ref = { id: first.id, updatedAt: first.updatedAt }
  const reports = reportHandlers(db, bus)
  const request = { requestId: crypto.randomUUID(), title: 'Dispatch', summary: '', cards: [ref] }
  writeFileSync(file, 'Week,Market,Planned,Delivered\nOne,Doha,not-a-number,5')
  expect((await handlers['dashboard:refresh-linked'](ref)).status).toBe('failed')
  expect(() => reports['reports:publish'](request)).toThrow(/refresh/i)
  const reviewed = { ...request, useLastSaved: [first.id] }
  const saved = reports['reports:publish'](reviewed)
  writeFileSync(file, original)
  expect((await handlers['dashboard:refresh-linked'](ref)).status).toBe('unchanged')
  expect(() => reports['reports:publish']({ ...reviewed, requestId: crypto.randomUUID() })).toThrow(/refresh/i)
  expect(reports['reports:publish'](reviewed)).toEqual(saved) // retry returns the same snapshot
  const snapshot = reports['reports:get']({ id: saved.id })
  expect(snapshot.cards[0]).toMatchObject({ sourceUnavailable: true, content: first.content })
  expect(JSON.stringify(snapshot)).not.toMatch(/not-a-number|Doha|number format/)
  const current = reports['reports:publish']({ ...request, requestId: crypto.randomUUID() })
  expect(reports['reports:get']({ id: current.id }).cards[0]).not.toHaveProperty('sourceUnavailable')
})

it('requires an exact, current picker token and never accepts a path in an IPC request', async () => {
  const handlers = linked()
  expect(await linkedCsvHandlers(db,bus,async()=>undefined)['dashboard:choose-csv'](undefined)).toBeNull()
  const preview = (await handlers['dashboard:choose-csv'](undefined))!
  const input = request(preview.token)
  await expect(handlers['dashboard:add-linked']({...input, path:file} as typeof input)).rejects.toThrow()
  await expect(handlers['dashboard:add-linked']({...input, token:'00000000-0000-4000-8000-000000000000'})).rejects.toThrow(/preview expired/)
  writeFileSync(file,original+'\nThree,Doha,2,1')
  await expect(handlers['dashboard:add-linked'](input)).rejects.toThrow(/changed after preview/)
  expect(db.prepare('select * from dashboard_csv_sources').all()).toEqual([])
  writeFileSync(file,original)
  const card = await handlers['dashboard:add-linked'](input)
  expect(await handlers['dashboard:add-linked'](input)).toEqual(card)
  expect(db.prepare('select count(*) as count from dashboard_csv_sources').get()?.count).toBe(1)
  await expect(handlers['dashboard:refresh-linked']({id:card.id,updatedAt:card.updatedAt,path:file} as {id:string;updatedAt:number})).rejects.toThrow()
  linkSync(file, join(dir,'other.csv'))
  expect(await handlers['dashboard:refresh-linked']({id:card.id,updatedAt:card.updatedAt})).toMatchObject({status:'failed',message:expect.stringMatching(/regular local CSV/)})
})

it('coalesces overlapping reads and cannot restore a card removed while reading', async () => {
  const handlers = linked(), first = await create(handlers), ref = {id:first.id,updatedAt:first.updatedAt}
  bus.events.length = 0
  writeFileSync(file,original+'\nThree,Doha,1,2')
  const [a,b] = await Promise.all([handlers['dashboard:refresh-linked'](ref),handlers['dashboard:refresh-linked'](ref)])
  expect(a.status).toBe('updated')
  expect(a).toEqual(b)
  expect(bus.of('dashboard:changed')).toHaveLength(1)
  const pending = handlers['dashboard:refresh-linked']({id:first.id,updatedAt:a.card!.updatedAt})
  dashboardHandlers(db,bus)['dashboard:layout']({id:first.id,action:'remove'})
  expect((await pending).status).toBe('stale')
  expect(db.prepare('select * from dashboard_csv_sources').all()).toEqual([])
})
