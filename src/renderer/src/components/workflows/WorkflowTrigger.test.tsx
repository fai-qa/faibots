import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Workflow, WorkflowRun } from '@shared/workflows'
import { seedMockData } from '../../lib/mock-seed'
import { useData } from '../../store/data'
import { useUi } from '../../store/ui'
import { installTestDom } from '../chat/test-dom'
import { WorkflowsView } from './WorkflowsView'

const bridge = vi.hoisted(() => ({ invoke: vi.fn(), on: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ ...bridge, errorMessage: String }))
const seed = seedMockData(1)
const workflow: Workflow = {id:'dispatch',name:'Dispatch',revision:1,updatedAt:1,webhookEnabled:true,
  steps:[{kind:'review',id:'release',name:'Approve pickup'}]}
const old: WorkflowRun = {id:'prior',workflowId:workflow.id,name:'Dispatch',revision:1,status:'completed',startedAt:1,updatedAt:1,
  input:'Earlier input',steps:workflow.steps,receipts:[{status:'done'}],cursor:1,output:'Earlier result'}
let active: WorkflowRun
const listeners = new Set<() => void>()
function change() { for (const notify of listeners) notify() }
let root: Root
let host: HTMLDivElement

beforeEach(async () => {
  vi.clearAllMocks()
  active={...old,id:'active',status:'running',output:'Current dispatch',startedAt:2,updatedAt:2,cursor:0,receipts:[{status:'running'}]}
  listeners.clear()
  bridge.on.mockImplementation((event: string, cb: () => void) => { if(event==='workflows:runs-changed') listeners.add(cb); return () => listeners.delete(cb) })
  bridge.invoke.mockImplementation(async (channel: string, req?: {runId:string}) => {
    if(channel==='workflows:list') return [{...workflow,id:'other',name:'Other workflow'},workflow]
    if(channel==='workflows:runs') return [active,old]
    if(channel==='workflows:run') return req?.runId===old.id ? old : active
    if(channel==='routines:webhook-status') return {enabled:true,listening:true,port:43211}
    throw Error(channel)
  })
  useData.setState({bots:seed.bots,settings:{...seed.settings,webhooks:{enabled:true,port:43211}}})
  useUi.setState({route:{kind:'workflows',workflowId:workflow.id,runId:old.id}})
  const dom=installTestDom(),create=dom.createElement.bind(dom)
  vi.spyOn(dom,'createElement').mockImplementation(tag => {
    const el=create(tag)
    if(tag==='select') Object.defineProperty(el,'options',{get:()=>el.querySelectorAll('option')})
    if(tag==='option') Object.defineProperty(el,'value',{get:()=>el.getAttribute('value')})
    return el
  })
  host=document.createElement('div')
  document.body.appendChild(host)
  root=(await import('react-dom/client')).createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.parentNode?.removeChild(host)
  useData.setState(useData.getInitialState())
  useUi.setState(useUi.getInitialState())
  vi.restoreAllMocks()
})
async function click(text:string) {
  const button=[...host.querySelectorAll('button')].find(item=>item.textContent===text)
  expect(button,text).toBeDefined()
  await act(async()=>button!.dispatchEvent(new MouseEvent('click',{bubbles:true})))
}

it('opens the linked workflow and run, tracks active delivery, directs the owner to review, and becomes ready after settlement',async()=>{
  await act(async()=>root.render(<WorkflowsView/>))
  expect(host.querySelector<HTMLInputElement>('[aria-label="Workflow name"]')?.value).toBe('Dispatch')
  expect(bridge.invoke).toHaveBeenCalledWith('workflows:run',{runId:'prior'})
  await act(async()=>host.querySelector('[aria-label="Run input"]')!.dispatchEvent(new MouseEvent('click',{bubbles:true})))
  await click('Trigger settings')
  expect(host.textContent).toContain('Run in progress. New events must wait')
  expect(host.textContent).not.toContain('Ready to receive local events.')
  active={...active,status:'waiting',updatedAt:3,receipts:[{status:'waiting'}]}
  await act(async()=>change())
  expect(host.textContent).toContain('Awaiting review. New events must wait')
  await click('Review active run')
  expect(host.textContent).toContain('Approve and continue')
  expect(bridge.invoke).toHaveBeenCalledWith('workflows:run',{runId:'active'})
  active={...active,status:'completed',updatedAt:4,cursor:1,receipts:[{status:'done'}]}
  await act(async()=>change())
  await act(async()=>host.querySelector('[aria-label="Run input"]')!.dispatchEvent(new MouseEvent('click',{bubbles:true})))
  await click('Trigger settings')
  expect(host.textContent).toContain('Ready to receive local events.')
  expect(host.textContent).not.toContain('Review active run')
  expect(host.textContent).not.toContain('Approve and continue')
})

it('keeps a newer approval visible when a linked historical run has expired', async () => {
  active={...active,status:'waiting',receipts:[{status:'waiting'}]}
  useUi.setState({route:{kind:'workflows',workflowId:workflow.id,runId:'expired'}})
  await act(async()=>root.render(<WorkflowsView/>))
  expect(host.textContent).toContain('The linked run is no longer in recent history.')
  expect(host.textContent).not.toContain('Approve and continue')
  expect(host.textContent).toContain('Review run')
  await click('Review run')
  expect(host.textContent).toContain('Approve and continue')
  expect(bridge.invoke).toHaveBeenCalledWith('workflows:run',{runId:'active'})
})
