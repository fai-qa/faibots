import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { openDatabase, type Db } from '../store/db'
import { fakeBus } from '../store/test-helpers'
import { dashboardHandlers, dashboardTool, listDashboardCardsTool } from './dashboard'
import { reportHandlers, publishDashboardReportTool } from './reports'
import type { ToolContext } from '../contracts'

let db: Db
const bus = fakeBus()
beforeEach(() => { db = openDatabase(':memory:') })
afterEach(() => db.close())
const note = {title:'Week 4',content:{kind:'note' as const,text:'Delivered 58 of 60.'}}
const ctx = (chat='one', action='a') => ({ bot:{id:'specialist'},conversation:{id:chat},turnId:'t',callId:'c',actionId:action,signal:new AbortController().signal }) as ToolContext

it('keeps the exact reviewed values across edits, retries and removal of the source card', () => {
  const board = dashboardHandlers(db,bus), reports = reportHandlers(db,bus)
  const card = board['dashboard:add'](note)
  const req = {requestId:randomUUID(),title:'Weekly review',summary:'4 weeks',cards:[{id:card.id,updatedAt:card.updatedAt}]}
  const report = reports['reports:publish'](req)
  expect(reports['reports:publish'](req)).toEqual(report)
  board['dashboard:edit']({id:card.id,fields:{...note,title:'Revised week'}})
  expect(() => reports['reports:publish']({...req,requestId:randomUUID()})).toThrow(/changed/)
  board['dashboard:layout']({id:card.id,action:'remove'})
  expect(reports['reports:get']({id:report.id}).cards).toEqual([{...note,updatedAt:card.updatedAt}])
  reports['reports:remove']({id:report.id})
  expect(() => reports['reports:publish'](req)).toThrow(/removed/)
  expect(reports['reports:list'](undefined)).toEqual([])
})

it('admits only cards authored by the publishing bot in its current chat, once per tool call', async () => {
  const board = dashboardHandlers(db,bus), reports = reportHandlers(db,bus)
  const cardTool = dashboardTool(db,bus), publish = publishDashboardReportTool(db,bus)
  await cardTool.execute(note,ctx())
  const card = board['dashboard:list']().find(c => c.origin)!
  const ref = {id:card.id,updatedAt:card.updatedAt}
  const input = {title:'Audit',summary:'A saved result',cards:[ref]}
  expect((await publish.execute(input,ctx('other'))).isError).toBe(true)
  expect((await publish.execute({...input,cards:[{...ref,id:'live-team'}]},ctx())).isError).toBe(true)
  expect((await publish.execute({...input,cards:[ref,ref]},ctx())).isError).toBe(true)
  expect((await publish.execute({...input,cards:[{id:card.id}]},ctx())).isError).toBe(true)
  expect((await publish.execute({title:'Legacy draft',summary:'',cardIds:[card.id]},ctx())).isError).toBe(true)
  expect(reports['reports:list'](undefined)).toHaveLength(0)
  await publish.execute(input,ctx())
  await publish.execute(input,ctx())
  expect(reports['reports:list'](undefined)).toHaveLength(1)
})

it('rejects a revision edited while approval is pending and replays only the completed snapshot', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1700000000000)
  try {
    const board = dashboardHandlers(db,bus), reports = reportHandlers(db,bus)
    const save = dashboardTool(db,bus), read = listDashboardCardsTool(db), publish = publishDashboardReportTool(db,bus)
    await save.execute(note, ctx())
    const card = board['dashboard:list']().find(c => c.origin)!
    const readReference = async () => {
      const block = (await read.execute({id:card.id}, ctx())).content[0]!
      if (block.type !== 'text') throw Error('Expected saved card metadata')
      const { id, updatedAt } = JSON.parse(block.text)
      return { id, updatedAt }
    }
    const pending = { title:'Dispatch report', summary:'Weekly briefing', cards:[await readReference()] }
    board['dashboard:layout']({id:card.id,action:'wider'})
    await save.execute({...note,id:card.id,title:'Updated dispatch'}, ctx('one','edit'))
    const denied = await publish.execute(pending, ctx())
    expect(denied.isError).toBe(true)
    expect(denied.content[0]).toMatchObject({text:expect.stringMatching(/changed.*updatedAt.*approval/i)})
    expect(reports['reports:list'](undefined)).toHaveLength(0)
    const reread = await readReference()
    expect(reread.updatedAt).toBeGreaterThan(pending.cards[0]!.updatedAt)
    expect(board['dashboard:list']().find(c => c.id === card.id)?.wide).toBe(true)
    const approved = {...pending,cards:[reread]}
    const first = await publish.execute(approved, ctx('one','publish-reviewed'))
    expect(first.isError).toBeFalsy()
    await save.execute({...note,id:card.id,title:'Later edit'}, ctx('one','edit-again'))
    expect(await publish.execute(approved, ctx('one','publish-reviewed'))).toEqual(first)
    const saved = reports['reports:list'](undefined)
    expect(saved).toHaveLength(1)
    expect(reports['reports:get']({id:saved[0]!.id}).cards).toEqual([{...note,title:'Updated dispatch',updatedAt:reread.updatedAt}])
  } finally { clock.mockRestore() }
})
