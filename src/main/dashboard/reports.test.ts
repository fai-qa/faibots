import { afterEach, beforeEach, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { openDatabase, type Db } from '../store/db'
import { fakeBus } from '../store/test-helpers'
import { dashboardHandlers, dashboardTool } from './dashboard'
import { reportHandlers, publishDashboardReportTool } from './reports'
import type { ToolContext } from '../contracts'

let db: Db
const bus = fakeBus()
beforeEach(() => { db = openDatabase(':memory:') })
afterEach(() => db.close())
const note = {title:'Week 4',content:{kind:'note' as const,text:'Delivered 58 of 60.'}}
const ctx = (chat='one') => ({ bot:{id:'specialist'},conversation:{id:chat},turnId:'t',callId:'c',actionId:'a',signal:new AbortController().signal }) as ToolContext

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
  const input = {title:'Audit',summary:'A saved result',cardIds:[card.id]}
  expect((await publish.execute(input,ctx('other'))).isError).toBe(true)
  expect((await publish.execute({...input,cardIds:['live-team']},ctx())).isError).toBe(true)
  expect((await publish.execute({...input,cardIds:[card.id,card.id]},ctx())).isError).toBe(true)
  expect(reports['reports:list'](undefined)).toHaveLength(0)
  await publish.execute(input,ctx())
  await publish.execute(input,ctx())
  expect(reports['reports:list'](undefined)).toHaveLength(1)
})
