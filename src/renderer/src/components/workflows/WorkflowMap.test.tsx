import { renderToStaticMarkup } from 'react-dom/server'
import { act } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkflowStep } from '@shared/workflows'
import { WorkflowMap } from './WorkflowMap'
import { installTestDom } from '../chat/test-dom'
import { arrange, connectionEdit, copyWorkflowLayout, fitView, makeGraph, readLayout, routeWires, wireGeometry, writeLayout, zoomAt, type Point, type WorkflowPortOrigin } from './workflow-canvas-model'
import type { AddStepKind } from './workflow-editing'
import { pickerPlacement } from './WorkflowPortPicker'

const botTask = (id: string): WorkflowStep => ({ kind: 'task', id, name: id, botId: 'writer', prompt: 'Write the note' })
const sample: WorkflowStep[] = [
  botTask('Draft'), { id: 'Decide', kind: 'condition', name: 'Decide', contains: 'yes', otherwise: 'Last' },
  { id: 'Review', kind: 'review', name: 'Review' }, { ...botTask('Last'), kind: 'task', botId: 'writer', prompt: 'Write the note', source: { stepId: 'Draft' } }
]

function useStorage() {
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => items.set(key, value), removeItem: (key: string) => items.delete(key) })
}

afterEach(() => vi.unstubAllGlobals())

it('describes directed gates, branches and separately selected inputs without reporting runtime costs', () => {
  const steps: WorkflowStep[] = [
    { kind: 'condition', id: 'input', name: 'Urgent request?', contains: 'urgent', otherwise: 'review' },
    { kind: 'task', id: 'prepare', name: 'Prepare response', botId: 'editor', prompt: 'Draft the response.', source: 'input' },
    { kind: 'review', id: 'review', name: 'Review response' }
  ]
  const markup = renderToStaticMarkup(<WorkflowMap steps={steps} bots={[{ id: 'editor', name: 'Dispatch lead' }]} webhook />)
  expect(markup).toContain('Run input → Urgent request?')
  expect(markup).toContain('Urgent request? → Prepare response (Match)')
  expect(markup).toContain('Urgent request? → Review response (Otherwise)')
  expect(markup).toContain('Run input → Prepare response (Run input)')
  expect(markup).toContain('Prepare response → Review response')
  expect(markup).toContain('Review response → Run output')
  expect(markup).toContain('Dispatch lead')
  expect(markup).toContain('Manual + webhook')
  expect(markup).toContain('Saved in run history')
  expect(markup).not.toContain('calls/min')
  expect(markup).not.toContain('$0.00')
})

it('offers forward inputs and alternate paths that the workflow engine supports', () => {
  const { nodes } = makeGraph(sample, [], false)
  expect(connectionEdit(nodes, 'input', 'step:Draft')).toEqual({ kind: 'input', from: 'input', to: 'Draft' })
  expect(connectionEdit(nodes, 'step:Draft', 'step:Last')).toEqual({ kind: 'input', from: { stepId: 'Draft' }, to: 'Last' })
  expect(connectionEdit(nodes, 'step:Decide', 'finish')).toEqual({ kind: 'otherwise', from: 'Decide', to: null })
  expect(connectionEdit(nodes, 'step:Decide', 'step:Review')).toEqual({ kind: 'otherwise', from: 'Decide', to: 'Review' })
  for (const [source, target] of [['step:Last', 'step:Draft'], ['step:Draft', 'step:Draft'], ['input', 'finish'], ['step:Review', 'step:Last'], ['missing', 'input']] as const) {
    expect(connectionEdit(nodes, source, target)).toBeUndefined()
  }
})

it('projects the saved next target for both condition paths and skips connectors to bypassed steps', () => {
  const [first, gate, review, last] = sample
  const graph = makeGraph([{...first!, next:'Decide'}, {...gate!, next:'Last'}, {...review!, next:null}, last!], [], false)
  expect(graph.wires.filter(w => w.from === 'step:Decide').map(w => [w.kind,w.to])).toEqual([['next','step:Last'],['branch','step:Last']])
  expect(graph.wires.find(w => w.from === 'step:Review' && w.kind === 'next')?.to).toBe('finish')
  expect(connectionEdit(graph.nodes,'step:Decide','step:Review','next')).toEqual({kind:'next',from:'Decide',to:'Review'})
  expect(connectionEdit(graph.nodes,'step:Decide','finish','otherwise')).toEqual({kind:'otherwise',from:'Decide',to:null})
  expect(connectionEdit(graph.nodes,'step:Last','step:Draft','next')).toBeUndefined()
  expect(connectionEdit(graph.nodes,'step:Review','step:Last','data')).toBeUndefined()
})

it('anchors near the drop and flips the picker inside the canvas at its edges', () => {
  expect(pickerPlacement({x:60,y:40},{width:840,height:460},258,254)).toEqual({x:66,y:46})
  expect(pickerPlacement({x:830,y:450},{width:840,height:460},258,254)).toEqual({x:566,y:190})
  expect(pickerPlacement({x:110,y:100},{width:220,height:160},208,148)).toEqual({x:6,y:6})
})

it('separates Match and Otherwise after moving their destinations beside and above the condition', () => {
  const graph = makeGraph([{id:'gate',name:'Rush?',kind:'condition',contains:'rush',otherwise:null}, {id:'approve',name:'Approve rush delivery',kind:'review'}], [], false)
  const positions = arrange(graph.nodes, graph.wires, {input:{x:0,y:200}, 'step:gate':{x:230,y:50}, 'step:approve':{x:416,y:-70}, finish:{x:437,y:187}})
  const drawn = routeWires(graph.wires, graph.nodes, positions)
  const branches = drawn.filter(route => route.wire.from === 'step:gate')
  expect(branches.map(route => route.wire.label)).toEqual(['Match','Otherwise'])
  expect(Math.abs(branches[0]!.middle.y - branches[1]!.middle.y)).toBeGreaterThanOrEqual(35)
  expect(drawn.map(route => route.wire)).toEqual(graph.wires)
})

it('draws the no-match path above the cards and the explicitly selected output below them, including after a drag', () => {
  const { nodes, wires } = makeGraph(sample, [], false)
  const positions = arrange(nodes, wires, { 'step:Review': { x: 840, y: 115 } })
  expect(positions['step:Review']).toEqual({ x: 840, y: 115 })
  const routes = wires.map(wire => ({ ...wireGeometry(wire, nodes, positions), ...wire }))
  expect(routes.find(wire => wire.kind === 'branch')!.middle.y).toBeLessThan(0)
  expect(routes.find(wire => wire.kind === 'data')!.middle.y).toBeGreaterThan(209)
  expect(routes.filter(wire => wire.kind === 'next').map(wire => wire.insert)).toEqual([0, 1, 2, 3, 4])
  expect(routes.find(wire => wire.kind === 'branch')?.origin).toEqual({ kind:'otherwise', stepId:'Decide' })
  const view = fitView(nodes, positions, routes.map(wire => wire.middle), 650, 380, false)
  expect(view.x + positions.input!.x * view.zoom).toBeGreaterThan(0)
  expect(view.x + (positions.finish!.x + 158) * view.zoom).toBeLessThan(650)
  const anchor = { x: 320, y: 190 }, zoomed = zoomAt(view, 1, anchor)
  expect((anchor.x - zoomed.x) / zoomed.zoom).toBeCloseTo((anchor.x - view.x) / view.zoom)
  expect((anchor.y - zoomed.y) / zoomed.zoom).toBeCloseTo((anchor.y - view.y) / view.zoom)
})

it('isolates saved layout by workflow and survives invalid local data', () => {
  useStorage()
  const layout = { 'step:input': { x: 80, y: 120 } }
  writeLayout('draft', layout)
  copyWorkflowLayout('draft', 'saved')
  writeLayout('draft', {})
  expect(readLayout('saved')).toEqual(layout)
  expect(readLayout('draft')).toEqual({})
  localStorage.setItem('faibots.workflow-canvas.v1.saved', '{"input":{"x":9999999,"y":0},"step:ok":{"x":1,"y":9},"other":{"x":0,"y":7}}')
  expect(readLayout('saved')).toEqual({ 'step:ok': { x: 1, y: 9 } })
  localStorage.setItem('faibots.workflow-canvas.v1.saved', 'invalid')
  expect(readLayout('saved')).toEqual({})
})

it('places an isolated test receipt on the matching step and distinguishes failures and approvals', () => {
  const markup = renderToStaticMarkup(<WorkflowMap steps={sample} receipts={[undefined, { status: 'failed', detail: 'Bad input' }, { status: 'waiting' }]} />)
  expect(markup).toContain('data-status="failed" title="Bad input"')
  expect(markup).toContain('Awaiting approval')
  expect(markup).not.toContain('data-status="done"')
  expect(markup.indexOf('data-status="failed"')).toBeGreaterThan(markup.indexOf('data-node-key="step:Decide"'))
  expect(markup.indexOf('data-status="failed"')).toBeLessThan(markup.indexOf('data-node-key="step:Review"'))
})

it('opens the clicked insertion point, wires by two button activations and supports keyboard repositioning', async () => {
  installTestDom()
  useStorage()
  const { createRoot } = await import('react-dom/client')
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host), insert = vi.fn(), connect = vi.fn(() => true), select = vi.fn()
  const render = () => act(async () => root.render(<WorkflowMap workflowKey="local" steps={sample} onInsert={insert} onConnect={connect} select={select}/>))
  const button = (name: string) => host.querySelector<HTMLButtonElement>('[aria-label="' + name + '"]')!
  const click = (name: string) => act(async () => { button(name).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  try {
    await render()
    await click('Insert step before Review')
    expect(insert).toHaveBeenCalledWith(2, { kind: 'next', stepId: 'Decide' })
    await click('Connect output from Draft')
    expect(button('Connect to Last')).toBeTruthy()
    expect(button('Connect to Review')).toBeNull()
    await click('Connect to Last')
    expect(connect).toHaveBeenCalledWith({ kind: 'input', from: { stepId: 'Draft' }, to: 'Last' })
    await click('Connect no-match path from Decide')
    await click('Cancel connection')
    await click('Edit Draft')
    expect(select).toHaveBeenCalledWith('Draft')
    const draft = button('Edit Draft'), card = draft.parentElement ?? draft.parentNode as HTMLElement
    // The lightweight shared DOM shim implements attribute queries but has no Element.closest.
    Object.defineProperty(draft, 'closest', { value: (selector: string) => selector === '[data-node-key]' ? card : null })
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true })
    Object.defineProperty(event, 'shiftKey', { value: true })
    await act(async () => { draft.dispatchEvent(event) })
    expect(readLayout('local')['step:Draft']?.y).toBe(16)
    await click('Arrange steps in execution order')
    expect(readLayout('local')).toEqual({})
  } finally { await act(async () => root.unmount()); host.parentNode?.removeChild(host) }
})

it('keeps the wire to the drop point, cancels without creating a step, and supports pointer and keyboard creation', async () => {
  installTestDom()
  useStorage()
  const manual = { 'step:Review': { x: 400, y: 90 } }
  writeLayout('port', manual)
  const { createRoot } = await import('react-dom/client')
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host), add = vi.fn<(origin: WorkflowPortOrigin, kind: AddStepKind, point: Point) => string>(() => 'added'), connect = vi.fn()
  const lookup = (label: string) => host.querySelector<HTMLElement>('[aria-label="'+label+'"]')!
  const click = async (el: HTMLElement) => act(async () => el.dispatchEvent(new MouseEvent('click', { bubbles:true })))
  const press = async (el: HTMLElement, key: string) => act(async () => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles:true })))
  const pointer = async (el: HTMLElement, type: string, x: number, y: number) => {
    const event = Object.assign(new MouseEvent(type, { bubbles:true }), {pointerId:7, isPrimary:true, clientX:x, clientY:y, button:0})
    await act(async () => el.dispatchEvent(event))
  }
  try {
    await act(async () => root.render(<WorkflowMap steps={sample} workflowKey="port" onAddConnected={add} onConnect={connect}/>))
    const stage = lookup('Workflow canvas'), port = lookup('Connect no-match path from Decide')
    const card = port.parentNode as HTMLElement
    // Chromium supplies geometry, hit testing and Element.closest; the shared test DOM models only attributes.
    stage.getBoundingClientRect = () => ({ left:8, top:12, width:800, height:370 }) as DOMRect
    stage.closest = () => null
    port.closest = ((s: string) => s === '[data-source-port]' ? port : s === '[data-node-key]' ? card : null) as typeof port.closest
    const hit = document.elementFromPoint
    document.elementFromPoint = () => stage
    try {
      const drag = async () => {
        await pointer(port,'pointerdown',310,190)
        await pointer(port,'pointermove',790,350)
        expect(host.querySelector('.wf-live-wire')).toBeTruthy()
        await pointer(port,'pointerup',790,350)
        expect(lookup('Add connected step')).toBeTruthy()
        expect(host.querySelector('.wf-live-wire')).toBeTruthy()
      }
      await drag()
      await press(lookup('Search connected steps'),'Escape')
      expect(host.querySelector('.wf-port-picker')).toBeNull()
      expect(document.activeElement).toBe(port)
      expect(add).not.toHaveBeenCalled()
      expect(readLayout('port')).toEqual(manual)
      await drag()
      await click(lookup('Request approval'))
      expect(add).toHaveBeenCalledWith({kind:'otherwise',stepId:'Decide'},'review', expect.objectContaining({x:expect.any(Number),y:expect.any(Number)}))
      expect(readLayout('port')).toEqual({ ...manual, 'step:added': add.mock.calls[0]![2] })
      expect(connect).not.toHaveBeenCalled()
      await click(lookup('Connect next step from Draft'))
      await click(host.querySelector<HTMLButtonElement>('.wf-port-add')!)
      const search = lookup('Search connected steps')
      await press(search,'ArrowDown'); await press(search,'Enter')
      expect(add).toHaveBeenLastCalledWith({kind:'next',stepId:'Draft'},'app',expect.any(Object))
    } finally { document.elementFromPoint = hit }
  } finally { await act(async () => root.unmount()); host.parentNode?.removeChild(host) }
})

it.each(['pan', 'zoom'])('accumulates consecutive wheel events before the next render during %s', async mode => {
  installTestDom()
  const { createRoot } = await import('react-dom/client')
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(<WorkflowMap steps={sample}/>))
    const stage = host.querySelector<HTMLElement>('.wf-stage')!
    stage.closest = () => null
    stage.getBoundingClientRect = () => ({ left: 10, top: 20 }) as DOMRect
    const readCamera = () => {
      const transform = host.querySelector<HTMLElement>('.wf-world')!.style.transform
      const [x, y, zoom] = transform.match(/-?[\d.]+/g)!.map(Number)
      return { x: x!, y: y!, zoom: zoom! }
    }
    const start = readCamera()
    await act(async () => {
      for (let i = 0; i < 3; i++) {
        const event = Object.assign(new MouseEvent('wheel', { bubbles: true }), {
          deltaMode: 0, deltaX: 2, deltaY: -8, ctrlKey: mode === 'zoom', clientX: 210, clientY: 150
        })
        stage.dispatchEvent(event)
      }
    })
    const expected = mode === 'zoom' ? zoomAt(start, start.zoom * Math.exp(24 / 350), { x: 200, y: 130 })
      : { ...start, x: start.x - 6, y: start.y + 24 }
    const actual = readCamera()
    expect(actual.zoom).toBeCloseTo(expected.zoom, 8)
    expect(actual.x).toBeCloseTo(expected.x, 8)
    expect(actual.y).toBeCloseTo(expected.y, 8)
  } finally { await act(async () => root.unmount()); host.parentNode?.removeChild(host) }
})

it('starts from a nested card title and completes outside the card after capture is retargeted', async () => {
  installTestDom()
  useStorage()
  const { createRoot } = await import('react-dom/client')
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host), select = vi.fn()
  try {
    await act(async () => root.render(<WorkflowMap steps={sample} workflowKey="capture" select={select}/>))
    const stage = host.querySelector<HTMLElement>('[aria-label="Workflow canvas"]')!
    const card = host.querySelector<HTMLButtonElement>('[aria-label="Edit Draft"]')!
    const title = card.querySelector<HTMLElement>('strong')!
    title.closest = ((s: string) => s === '.wf-card-button' ? card : s === '[data-node-key]' ? card.parentNode : null) as typeof title.closest
    title.setPointerCapture = vi.fn()
    card.setPointerCapture = vi.fn()
    stage.setPointerCapture = vi.fn()
    const listen = vi.spyOn(window, 'addEventListener')
    const pointer = async (target: HTMLElement, type: string, x: number, y: number) => {
      const event = Object.assign(new MouseEvent(type, { bubbles:true }), { pointerId:14, isPrimary:true, button:0, clientX:x, clientY:y })
      await act(async () => target.dispatchEvent(event))
    }
    await pointer(title, 'pointerdown', 637, 431)
    expect(document.activeElement).toBe(card)
    expect(card.setPointerCapture).toHaveBeenCalledWith(14)
    expect(title.setPointerCapture).not.toHaveBeenCalled()
    await pointer(title, 'lostpointercapture', 649, 440)
    await pointer(stage, 'pointermove', 652, 444)
    expect(stage.setPointerCapture).toHaveBeenCalledWith(14)
    await pointer(card, 'lostpointercapture', 655, 445)
    const release = listen.mock.calls.find(([name]) => name === 'pointerup')![1] as EventListener
    const outside = Object.assign(new MouseEvent('pointerup'), { pointerId:14, clientX:712, clientY:474 })
    await act(async () => release(outside))
    expect(readLayout('capture')['step:Draft']?.y).toBeGreaterThan(40)
    expect(select).not.toHaveBeenCalled()
    // A new short press retains the card as click target and opens its inspector.
    await pointer(title, 'pointerdown', 712, 474)
    await pointer(card, 'pointerup', 712, 474)
    await act(async () => card.dispatchEvent(new MouseEvent('click', { bubbles:true })))
    expect(select).toHaveBeenCalledWith('Draft')
  } finally { await act(async () => root.unmount()); host.parentNode?.removeChild(host); vi.restoreAllMocks() }
})
