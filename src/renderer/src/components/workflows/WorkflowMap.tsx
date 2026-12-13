import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { AlertCircle, Bot, Check, CircleDashed, CircleStop, Clock3, Flag, GitBranch, GripVertical, Hand, ListRestart, Maximize, Minus, Play, Plus, SkipForward, UserRoundCheck, Webhook, X, Zap } from 'lucide-react'
import type { Bot as WorkspaceBot } from '@shared/domain'
import type { StepReceipt, WorkflowStep } from '@shared/workflows'
import { AppBrandIcon } from '../ui/AppBrandIcon'
import { arrange, connectionEdit, fitView, makeGraph, nodeHeight, nodeWidth, portHeight, readLayout, routeWires, writeLayout, zoomAt,
  type CanvasNode, type Point, type PortKind, type Viewport, type WorkflowConnectionEdit, type WorkflowPortOrigin } from './workflow-canvas-model'
import type { AddStepKind } from './workflow-editing'
import { WorkflowPortPicker } from './WorkflowPortPicker'
import './workflow-map.css'

export { copyWorkflowLayout, type WorkflowConnectionEdit, type WorkflowPortOrigin } from './workflow-canvas-model'

interface Props {
  steps: WorkflowStep[]
  bots?: Pick<WorkspaceBot, 'id' | 'name'>[]
  webhook?: boolean
  receipts?: (StepReceipt | undefined)[]
  select?: (id: string) => void
  selected?: string
  selectedEndpoint?: 'input' | 'finish'
  workflowKey?: string
  onSelectEndpoint?: (endpoint: 'input' | 'finish') => void
  onInsert?: (index: number, origin?: WorkflowPortOrigin) => void
  onConnect?: (edit: WorkflowConnectionEdit) => boolean
  onAddConnected?: (origin: WorkflowPortOrigin, kind: AddStepKind, position: Point) => string | undefined
}

type Gesture = { pointer: number; start: Point; view: Viewport; moved: boolean } &
  ({ kind: 'pan' } | { kind: 'node'; key: string; origin: Point } | { kind: 'wire'; key: string; port: PortKind })
type PointerSample = Pick<globalThis.PointerEvent, 'pointerId' | 'clientX' | 'clientY'>
const icons = { input: Zap, task: Bot, review: UserRoundCheck, condition: GitBranch, finish: Flag }
const results = {
  pending: ['Pending', CircleDashed], running: ['Running', Play], waiting: ['Awaiting approval', Clock3], done: ['Completed', Check],
  skipped: ['Skipped', SkipForward], failed: ['Failed', AlertCircle], cancelled: ['Stopped', CircleStop], interrupted: ['Interrupted', AlertCircle]
} as const
const at = (x: number, y: number): Point => ({ x, y })
const boundCoordinate = (value: number) => Math.max(-16000, Math.min(16000, Math.round(value)))
const clampPosition = (point: Point) => at(boundCoordinate(point.x), boundCoordinate(point.y))

export function WorkflowMap(props: Props) {
  return <Canvas key={props.workflowKey ?? 'draft'} {...props} />
}

function Canvas({ steps, bots = [], webhook = false, receipts, select, selected, selectedEndpoint, workflowKey, onSelectEndpoint, onInsert, onConnect, onAddConnected }: Props) {
  const { nodes, wires } = useMemo(() => makeGraph(steps, bots, webhook), [steps, bots, webhook])
  const stage = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const stopTracking = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  const userNavigated = useRef(false)
  const [size, setSize] = useState({ width: 800, height: 370 })
  const [offsets, setOffsets] = useState(() => readLayout(workflowKey))
  const [moving, setMoving] = useState<{ key: string; point: Point } | null>(null)
  const [camera, setCamera] = useState<Viewport | null>(null)
  const [panMode, setPanMode] = useState(false)
  const [panning, setPanning] = useState(false)
  const [source, setSource] = useState<string | null>(null)
  const [outlet, setOutlet] = useState<PortKind>('next')
  const [picker, setPicker] = useState<{ anchor: Point; world: Point; origin: WorkflowPortOrigin } | null>(null)
  const portOpener = useRef<HTMLElement | null>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const [looseEnd, setLooseEnd] = useState<Point | null>(null)
  const [feedback, setFeedback] = useState('')
  const mapId = useId()

  const positions = arrange(nodes, wires, moving ? { ...offsets, [moving.key]: moving.point } : offsets)
  const connections = routeWires(wires, nodes, positions)
  const centers = connections.map(c => c.middle)
  const view = camera ?? fitView(nodes, positions, centers, size.width, size.height, true)
  const viewRef = useRef(view)
  viewRef.current = view
  const sourceNode = nodes.find(n => n.key === source)
  const names = new Map(nodes.map(n => [n.key, n.name]))
  useEffect(() => () => { stopTracking.current?.() }, [])

  useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    let measuredWidth = 0, measuredHeight = 0
    const measure = () => {
      if (!el.clientWidth || !el.clientHeight || (measuredWidth === el.clientWidth && measuredHeight === el.clientHeight)) return
      measuredWidth = el.clientWidth; measuredHeight = el.clientHeight
      setSize({ width: measuredWidth, height: measuredHeight })
      if (!userNavigated.current) setCamera(null)
    }
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [])

  useEffect(() => {
    const el = stage.current
    if (!el) return
    function wheel(event: WheelEvent) {
      if ((event.target as Element).closest('button:not(.wf-card-button),[data-canvas-controls]')) return
      if (gesture.current || el!.querySelector('.wf-port-picker')) return
      event.preventDefault()
      userNavigated.current = true
      const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el!.clientHeight : 1
      const dx = event.deltaX * multiplier, dy = event.deltaY * multiplier
      const fallback = viewRef.current
      if (event.ctrlKey || event.metaKey) {
        const rect = el!.getBoundingClientRect()
        const anchor = at(event.clientX - rect.left, event.clientY - rect.top)
        setCamera(previous => {
          const current = previous ?? fallback
          return zoomAt(current, current.zoom * Math.exp(-dy / 350), anchor)
        })
      } else {
        const delta = event.shiftKey ? at(dy, dx) : at(dx, dy)
        setCamera(previous => {
          const current = previous ?? fallback
          return { ...current, x: current.x - delta.x, y: current.y - delta.y }
        })
      }
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  function persist(key: string, point: Point) {
    const valid = Object.fromEntries(nodes.filter(n => offsets[n.key]).map(n => [n.key, offsets[n.key]!]))
    const updated = { ...valid, [key]: clampPosition(point) }
    setOffsets(updated)
    writeLayout(workflowKey, updated)
  }
  function cancelLink() { setSource(null); setLooseEnd(null); setPicker(null) }
  function restorePort() { cancelLink(); portOpener.current?.focus() }
  useEffect(() => {
    if (!picker) return
    const outside = (event: globalThis.PointerEvent) => {
      if (!(event.target as Element).closest('.wf-port-picker')) cancelLink()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [picker])
  function connect(from: string, to: string, port: PortKind) {
    const edit = connectionEdit(nodes, from, to, port)
    if (!edit || !onConnect) return false
    if (!onConnect(edit)) {
      setFeedback('')
      return false
    }
    setFeedback(edit.kind === 'input' ? 'Step input updated.' : 'Workflow path updated.')
    cancelLink()
    return true
  }
  function selectNode(n: CanvasNode) {
    if (sourceNode) { connect(sourceNode.key, n.key, outlet); return }
    if (n.stepId !== undefined) select?.(n.stepId)
    else if (n.kind === 'input' || n.kind === 'finish') onSelectEndpoint?.(n.kind)
  }
  function fit() { userNavigated.current = false; setCamera(fitView(nodes, positions, centers, size.width, size.height, false)) }
  function zoom(by: number) { userNavigated.current = true; setCamera(zoomAt(view, view.zoom * by, at(size.width / 2, size.height / 2))) }
  function reset() {
    userNavigated.current = false
    setOffsets({}); writeLayout(workflowKey, {}); setCamera(null); cancelLink(); setFeedback('Workflow arranged in execution order.')
  }
  function pointInWorld(client: Point, viewport: Viewport) {
    const bounds = stage.current!.getBoundingClientRect()
    return at((client.x - bounds.left - viewport.x) / viewport.zoom, (client.y - bounds.top - viewport.y) / viewport.zoom)
  }
  function openConnected(key: string, port: PortKind, anchor: Point, viewport: Viewport) {
    const node = nodes.find(item => item.key === key)
    if (!node || port === 'data' || !onAddConnected) { cancelLink(); return }
    const world = at((anchor.x - viewport.x) / viewport.zoom, (anchor.y - viewport.y) / viewport.zoom)
    setCamera(viewport); setSource(key); setOutlet(port); setLooseEnd(world)
    setPicker({ anchor, world, origin: { kind: port, ...(node.stepId !== undefined && { stepId: node.stepId }) } })
  }
  function addAtPort(kind: AddStepKind) {
    if (!picker || !onAddConnected) return
    const point = clampPosition(at(picker.world.x, picker.world.y - nodeHeight / 2))
    const id = onAddConnected(picker.origin, kind, point)
    if (id !== undefined) {
      persist('step:'+id, point)
      setFeedback('Connected step added.')
    }
    cancelLink()
  }
  function keyboardPicker() {
    if (!sourceNode) return
    const pos = positions[sourceNode.key]!
    const x = view.x + (pos.x + nodeWidth(sourceNode) + 72) * view.zoom
    const y = view.y + (pos.y + portHeight(sourceNode, outlet) + 56) * view.zoom
    openConnected(sourceNode.key, outlet, at(Math.min(size.width-20, Math.max(20,x)), Math.min(size.height-45, Math.max(20,y))), view)
  }
  function down(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current || !event.isPrimary || (event.button !== 0 && event.button !== 1)) return
    suppressClick.current = false
    const target = event.target as Element
    if (target.closest('[data-canvas-controls],.wf-insert,.wf-first-insert')) return
    const key = target.closest('[data-node-key]')?.getAttribute('data-node-key')
    const port = target.closest('[data-source-port]')
    if (sourceNode && !port && key && !panMode && event.button !== 1) return
    const base = { pointer: event.pointerId, start: at(event.clientX, event.clientY), view, moved: false }
    if (!panMode && event.button === 0 && key && port) {
      portOpener.current = port as HTMLElement
      gesture.current = { ...base, kind: 'wire', key, port: port.getAttribute('data-source-port') as PortKind }
    }
    else if (!panMode && event.button === 0 && key) gesture.current = { ...base, kind: 'node', key, origin: positions[key]! }
    else gesture.current = { ...base, kind: 'pan' }
    // A press belongs to its button, including presses on a nested title, SVG or app logo.
    const control = port as HTMLElement | null ?? target.closest<HTMLElement>('.wf-card-button') ?? event.currentTarget
    event.preventDefault()
    control.focus({ preventScroll:true })
    control.setPointerCapture?.(event.pointerId)
    const outsideMove = (sample: globalThis.PointerEvent) => {
      if (!stage.current?.contains(sample.target as Node)) move(sample)
    }
    const released = (sample: globalThis.PointerEvent) => end(sample, false)
    const cancelled = (sample: globalThis.PointerEvent) => end(sample, true)
    const blurred = () => end({pointerId:event.pointerId, clientX:event.clientX, clientY:event.clientY}, true)
    // Chromium can retarget a captured pointer during layout. A release still concludes this gesture.
    window.addEventListener('pointermove', outsideMove)
    window.addEventListener('pointerup', released)
    window.addEventListener('pointercancel', cancelled)
    window.addEventListener('blur', blurred)
    stopTracking.current = () => {
      window.removeEventListener('pointermove', outsideMove)
      window.removeEventListener('pointerup', released)
      window.removeEventListener('pointercancel', cancelled)
      window.removeEventListener('blur', blurred)
      stopTracking.current = null
    }
  }
  function move(event: PointerSample) {
    const g = gesture.current
    if (!g || g.pointer !== event.pointerId) return
    const dx = event.clientX - g.start.x, dy = event.clientY - g.start.y
    if (!g.moved && Math.hypot(dx, dy) < 4) return
    if (!g.moved) {
      // The stage survives node re-layout. A tap stays captured by the original button for native click activation.
      stage.current?.setPointerCapture?.(event.pointerId)
      g.moved = true
    }
    if (g.kind === 'pan') {
      userNavigated.current = true
      setPanning(true)
      setCamera({ zoom: g.view.zoom, x: g.view.x + dx, y: g.view.y + dy })
    } else if (g.kind === 'node') {
      setCamera(g.view)
      setMoving({ key: g.key, point: clampPosition(at(g.origin.x + dx / g.view.zoom, g.origin.y + dy / g.view.zoom)) })
    } else {
      setSource(g.key); setOutlet(g.port)
      setLooseEnd(pointInWorld(at(event.clientX, event.clientY), g.view))
    }
  }
  function end(event: PointerSample, cancelled: boolean) {
    const g = gesture.current
    if (!g || g.pointer !== event.pointerId) return
    gesture.current = null
    stopTracking.current?.()
    suppressClick.current = g.moved
    if (g.moved && !cancelled) {
      if (g.kind === 'node') {
        persist(g.key, at(g.origin.x + (event.clientX - g.start.x) / g.view.zoom, g.origin.y + (event.clientY - g.start.y) / g.view.zoom))
      } else if (g.kind === 'wire') {
        const hit = document.elementFromPoint(event.clientX, event.clientY)
        const target = hit?.closest('[data-node-key]')
        if (target && stage.current?.contains(target) && connect(g.key, target.getAttribute('data-node-key')!, g.port)) return
        if (hit && !target && stage.current?.contains(hit) && !hit.closest('button,[data-canvas-controls]')) {
          const bounds = stage.current.getBoundingClientRect()
          openConnected(g.key, g.port, at(event.clientX-bounds.left, event.clientY-bounds.top), g.view)
          return
        }
        cancelLink()
      }
    } else if ((cancelled && g.kind === 'wire') || (!g.moved && g.kind === 'pan')) cancelLink()
    setMoving(null); setPanning(false); setLooseEnd(null)
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && (source || gesture.current)) {
      event.preventDefault(); event.stopPropagation(); gesture.current = null; stopTracking.current?.(); setMoving(null); setPanning(false); restorePort(); return
    }
    const key = (event.target as Element).closest('[data-node-key]')?.getAttribute('data-node-key')
    const dirs: Record<string, Point> = { ArrowUp: at(0, -16), ArrowDown: at(0, 16), ArrowLeft: at(-16, 0), ArrowRight: at(16, 0) }
    const delta = dirs[event.key]
    if (key && event.shiftKey && delta) {
      event.preventDefault(); setCamera(view); persist(key, at(positions[key]!.x + delta.x, positions[key]!.y + delta.y)); return
    }
    if (event.target !== stage.current) return
    if (delta) { event.preventDefault(); userNavigated.current = true; setCamera({ ...view, x: view.x - delta.x * 3, y: view.y - delta.y * 3 }); return }
    if (event.key === '+' || event.key === '=') { event.preventDefault(); zoom(1.2) }
    if (event.key === '-') { event.preventDefault(); zoom(1 / 1.2) }
    if (event.key === '0') { event.preventDefault(); fit() }
  }
  function reveal(node: CanvasNode) {
    const p = positions[node.key]!, left = view.x + p.x * view.zoom, top = view.y + p.y * view.zoom
    const w = nodeWidth(node) * view.zoom, h = nodeHeight * view.zoom
    const dx = Math.max(20 - left, 0) - Math.max(left + w + 20 - size.width, 0)
    const dy = Math.max(18 - top, 0) - Math.max(top + h + 56 - size.height, 0)
    if (dx || dy) setCamera({ ...view, x: view.x + dx, y: view.y + dy })
  }
  useLayoutEffect(() => {
    const chosen = nodes.find(n => selectedEndpoint ? n.key === selectedEndpoint : selected && n.stepId === selected)
    if (chosen) reveal(chosen)
  }, [selected, selectedEndpoint, size.width, size.height])
  function insert(index: number, origin?: WorkflowPortOrigin) { cancelLink(); if (origin) onInsert?.(index, origin); else onInsert?.(index) }
  return <section className="wf-map" aria-label="Workflow map">
    <p id={mapId+'help'} className="sr-only">Drag empty space to pan. Use Shift and an arrow key on a step to move it.{onConnect && ' Choose an output port, then a destination to connect steps.'}{onAddConnected && ' Drag a path into empty space or choose Add connected step to create a step.'} Press Escape to cancel.</p>
    <div ref={stage} className="wf-stage" data-pan={panMode || undefined} data-moving={!!moving || panning || undefined} tabIndex={0}
      aria-label="Workflow canvas" role="region" aria-describedby={mapId+'help'}
      style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${18 * view.zoom}px ${18 * view.zoom}px` }}
      onPointerDown={down} onPointerMove={move} onPointerUp={event => end(event, false)} onPointerCancel={event => end(event, true)}
      onDragStart={event => event.preventDefault()} onKeyDown={keyDown}
      onClickCapture={event => { if (suppressClick.current && event.detail) { event.stopPropagation(); suppressClick.current = false } }}
      onDoubleClick={event => { if (event.target === stage.current) fit() }}>
      <div className="wf-world" style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.zoom})` }}>
        <svg className="wf-paths" width="1" height="1" aria-hidden="true">
          <defs>{['next','branch','data'].map(kind => <marker key={kind} id={mapId+kind} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path className={'wf-cap wf-edge-'+kind} d="M1 1 L6 4 L1 7"/>
          </marker>)}</defs>
          {connections.map(({wire, path, middle}) => <g key={wire.kind+':'+wire.from+':'+wire.to} data-connection={wire.kind}>
            <path d={path} className={'wf-edge wf-edge-'+wire.kind} markerEnd={'url(#'+mapId+wire.kind+')'}/>
            {wire.label && <text x={middle.x} y={middle.y-12} textAnchor="middle" className={'wf-edge-label wf-edge-'+wire.kind}>{wire.label}</text>}
          </g>)}
          {sourceNode && looseEnd && <g className="wf-wire-preview" data-outlet={outlet}>
            <path className="wf-live-wire" d={`M${positions[sourceNode.key]!.x+nodeWidth(sourceNode)} ${positions[sourceNode.key]!.y+portHeight(sourceNode,outlet)} C${positions[sourceNode.key]!.x+nodeWidth(sourceNode)+58} ${positions[sourceNode.key]!.y+portHeight(sourceNode,outlet)} ${looseEnd.x-42} ${looseEnd.y} ${looseEnd.x} ${looseEnd.y}`}/>
            <circle cx={looseEnd.x} cy={looseEnd.y} r={3.5}/></g>}
        </svg>
        <ol className="wf-nodes" aria-label="Execution order">{nodes.map((n, i) => {
          const Icon = n.kind === 'input' && webhook ? Webhook : icons[n.kind]
          const pos = positions[n.key]!, chosen = n.stepId !== undefined ? selected === n.stepId && !selectedEndpoint : selectedEndpoint === n.kind
          const ports: PortKind[] = n.kind === 'finish' ? [] : n.kind === 'condition' ? ['next','otherwise'] : ['next']
          if (n.kind === 'task' && onConnect && nodes.some(dest => !!connectionEdit(nodes,n.key,dest.key,'data'))) ports.push('data')
          const canReceive = !!onConnect && source !== null && !!connectionEdit(nodes, source, n.key, outlet)
          const receipt = n.stepId !== undefined ? receipts?.[i-1] : undefined
          const result = receipt && results[receipt.status]
          const ResultIcon = result?.[1]
          return <li data-workflow-node={n.kind} data-node-key={n.key} key={n.key} data-selected={chosen || undefined}
            data-target={canReceive || undefined} data-source={source === n.key || undefined} data-lifting={moving?.key === n.key || undefined}
            style={{ left: pos.x, top: pos.y, width: nodeWidth(n), height: nodeHeight }} onFocus={() => {
              if (!gesture.current && stage.current?.querySelector(':focus-visible')) reveal(n)
            }}>
            {canReceive ? <button type="button" className="wf-socket wf-socket-in wf-target-port" aria-label={'Receive connection at '+n.name} onClick={() => connect(source!, n.key, outlet)} />
              : n.kind !== 'input' && <span className="wf-socket wf-socket-in" aria-hidden="true" />}
            <button type="button" className="wf-card-button" aria-current={chosen ? 'step' : undefined}
              aria-label={canReceive ? 'Connect to '+n.name : n.stepId && select ? 'Edit '+n.name : n.name} aria-disabled={sourceNode && !canReceive ? true : undefined}
              title={n.name+' · '+n.detail} onClick={() => { if (!panMode) selectNode(n) }}>
              <span className="wf-card-heading"><span className="wf-stamp">{n.connection ? <AppBrandIcon id={n.connection} size={17}/> : <Icon size={16} strokeWidth={1.8} aria-hidden="true"/>}</span>
                <span className="wf-node-role">{n.role}</span><GripVertical className="wf-grip" size={13} aria-hidden="true"/></span>
              <strong className="wf-node-name">{n.name}</strong>
              <span className="wf-node-detail">{n.detail}</span>
            </button>
            {receipt && result && ResultIcon && <span className="wf-receipt" data-status={receipt.status} title={receipt.detail}><ResultIcon size={12} aria-hidden="true"/> {result[0]}</span>}
            {ports.map(port => {
              const active = source === n.key && outlet === port
              const label = port === 'data' || n.kind === 'input' ? 'Connect output from ' : port === 'otherwise' ? 'Connect no-match path from ' :
                n.kind === 'condition' ? 'Connect match path from ' : 'Connect next step from '
              const title = port === 'data' ? 'Use this output as another step’s input' : port === 'otherwise' ? 'Otherwise · drag to connect or add a step' :
                n.kind === 'condition' ? 'Match · drag to connect or add a step' : 'Drag to connect or add a step'
              const enabled = (port !== 'data' && onAddConnected) || (onConnect && nodes.some(dest => !!connectionEdit(nodes,n.key,dest.key,port)))
              const style = { top: portHeight(n,port) }
              return enabled ? <button type="button" key={port} className="wf-socket wf-socket-out wf-live-port" data-source-port={port}
                aria-label={label+n.name} aria-pressed={active} title={title} style={style} onClick={event => {
                  if (panMode) return
                  if (active) { cancelLink(); return }
                  setSource(n.key); setOutlet(port); setLooseEnd(null); setPicker(null); portOpener.current = event.currentTarget
                  if (event.detail === 0 && port !== 'data' && onAddConnected) window.requestAnimationFrame(() => addButton.current?.focus())
                }} /> : <span key={port} style={style} className="wf-socket wf-socket-out" aria-hidden="true"/>
            })}
          </li>
        })}</ol>
        {onInsert && connections.filter(c => c.wire.insert !== undefined).map(({wire, middle}) => {
          const shared = wires.filter(item => item.kind === 'next' && item.to === wire.to).length > 1
          const label = wire.kind === 'branch' ? 'Insert on no-match path from '+names.get(wire.from) : 'Insert step before '+names.get(wire.to)+(shared ? ' from '+names.get(wire.from) : '')
          return <button type="button" className="wf-insert" key={wire.kind+wire.from+wire.to} style={{ left:middle.x, top:middle.y }}
            title={label} aria-label={label} onClick={() => insert(wire.insert!, wire.origin)}><Plus size={13}/></button>
        })}
        {onInsert && nodes.length === 1 && <button className="wf-first-insert" type="button" style={{left:positions.input!.x+nodeWidth(nodes[0]!)+23, top:positions.input!.y+nodeHeight/2}}
          onClick={() => insert(0)}><Plus size={14}/> Add first step</button>}
      </div>
      {picker && <WorkflowPortPicker anchor={picker.anchor} size={size} close={restorePort} add={addAtPort}/>}
      {sourceNode && !picker && !looseEnd && <div className="wf-connect-hint" data-canvas-controls>
        <span role="status">{outlet === 'data' ? 'Choose a bot or app step to receive this output.' : outlet === 'otherwise' ? 'Choose the destination for Otherwise.' :
          sourceNode.kind === 'input' ? 'Add a first step or send the run input to a bot.' : 'Choose the next step.'}</span>
        {onAddConnected && outlet !== 'data' && <button ref={addButton} className="wf-port-add" type="button" onClick={keyboardPicker}><Plus size={14}/>Add connected step</button>}
        <button type="button" aria-label="Cancel connection" onClick={restorePort}><X size={14}/></button>
      </div>}
      <div className="wf-control-bar" data-canvas-controls>
        <div className="wf-view-controls" role="group" aria-label="Canvas controls">
          <button type="button" title="Pan canvas" aria-label="Pan canvas" aria-pressed={panMode} onClick={() => { setPanMode(!panMode); cancelLink() }}><Hand size={16}/></button>
          <span className="wf-separator"/>
          <button type="button" title="Zoom out" aria-label="Zoom out" disabled={view.zoom <= 0.16} onClick={() => zoom(1/1.2)}><Minus size={15}/></button>
          <output aria-label="Canvas zoom">{Math.round(view.zoom*100)}%</output>
          <button type="button" title="Zoom in" aria-label="Zoom in" disabled={view.zoom >= 2} onClick={() => zoom(1.2)}><Plus size={15}/></button>
          <span className="wf-separator"/>
          <button type="button" title="Fit workflow" aria-label="Fit workflow" onClick={fit}><Maximize size={14}/></button>
          <button type="button" title="Arrange steps in execution order" aria-label="Arrange steps in execution order" onClick={reset}><ListRestart size={16}/></button>
        </div>
        {onInsert && steps.length > 0 && <button type="button" className="wf-add-button" onClick={() => insert(steps.length)}><Plus size={15}/> Add step</button>}
      </div>
    </div>
    <span role="status" className="sr-only">{feedback}</span>
    <ol className="sr-only" aria-label="Directed connections">{wires.map(w => <li key={w.kind+':'+w.from+':'+w.to}>{names.get(w.from)} → {names.get(w.to)}{w.label && ' ('+w.label+')'}</li>)}</ol>
  </section>
}
