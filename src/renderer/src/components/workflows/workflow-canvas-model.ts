import type { WorkflowStep } from '@shared/workflows'

export type Point = { x: number; y: number }
export type Viewport = Point & { zoom: number }
export type WorkflowPortOrigin = { kind: 'next' | 'otherwise'; stepId?: string }
export type PortKind = WorkflowPortOrigin['kind'] | 'data'
export type WorkflowConnectionEdit =
  | { kind: 'next'; from: string; to: string | null }
  | { kind: 'input'; from: 'input' | { stepId: string }; to: string }
  | { kind: 'otherwise'; from: string; to: string | null }

export type CanvasNode = {
  key: string
  kind: 'input' | 'finish' | WorkflowStep['kind']
  name: string
  role: string
  detail: string
  stepId?: string
  connection?: string
}
export type Wire = { from: string; to: string; kind: 'next' | 'data' | 'branch'; label?: string; lane: number; insert?: number; origin?: WorkflowPortOrigin }
export const nodeHeight = 107
export const nodeWidth = (node: CanvasNode) => node.kind === 'input' || node.kind === 'finish' ? 158 : 194
const stepKey = (id: string) => 'step:' + id

export function makeGraph(steps: WorkflowStep[], bots: ReadonlyArray<{ id: string; name: string }>, webhook: boolean) {
  const nodes: CanvasNode[] = [{ key: 'input', kind: 'input', name: 'Run input', role: 'Trigger', detail: webhook ? 'Manual + webhook' : 'Manual start' }]
  const wires: Wire[] = []
  const indexOf = new Map(steps.map((step, i) => [step.id, i]))
  const destination = (id: string | null) => id === null ? 'finish' : stepKey(id)
  function addRoute(from: string, to: string | null, origin: WorkflowPortOrigin, label?: string) {
    if (to !== null && !indexOf.has(to)) return
    wires.push({ from, to: destination(to), kind: origin.kind === 'next' ? 'next' : 'branch',
      label, origin, lane: 0, insert: to === null ? steps.length : indexOf.get(to)! })
  }
  if (steps[0]) addRoute('input', steps[0].id, { kind: 'next' })
  for (const [i, step] of steps.entries()) {
    const key = stepKey(step.id)
    const role = step.kind === 'task' ? (step.requiredTool ? 'App action' : 'Bot task') : step.kind === 'review' ? 'Approval' : 'Condition'
    const detail = step.kind === 'task'
      ? step.requiredTool ? [step.requiredTool.connection || 'Choose an app', step.requiredTool.name].filter(Boolean).join(' · ')
        : bots.find(bot => bot.id === step.botId)?.name || 'Choose a bot'
      : step.kind === 'review' ? 'Approve or decline' : step.contains ? 'Contains “' + step.contains + '”' : 'Choose matching text'
    nodes.push({ key, kind: step.kind, name: step.name || role, role, detail, stepId: step.id,
      connection: step.kind === 'task' ? step.requiredTool?.connection.toLowerCase().trim().replace(/\s+/gu, '-') : undefined })
    const next = step.next === undefined ? steps[i + 1]?.id ?? null : step.next
    addRoute(key, next, { kind: 'next', stepId: step.id }, step.kind === 'condition' ? 'Match' : undefined)
    if (step.kind === 'condition') addRoute(key, step.otherwise, { kind: 'otherwise', stepId: step.id }, 'Otherwise')
    if (step.kind === 'task' && step.source) {
      const from = step.source === 'input' ? 'input' : stepKey(step.source.stepId)
      if (!wires.some(w => w.from === from && w.to === key && w.kind === 'next')) {
        wires.push({ from, to: key, kind: 'data', label: step.source === 'input' ? 'Run input' : 'Selected output', lane: 0 })
      }
    }
  }
  if (steps.length) nodes.push({ key: 'finish', kind: 'finish', name: 'Run output', role: 'Result', detail: 'Saved in run history' })
  const keys = new Set(nodes.map(node => node.key))
  return { nodes, wires: wires.filter(wire => keys.has(wire.from) && keys.has(wire.to)) }
}

export function connectionEdit(nodes: CanvasNode[], from: string, to: string, port?: PortKind): WorkflowConnectionEdit | undefined {
  const sourceIndex = nodes.findIndex(node => node.key === from)
  const targetIndex = nodes.findIndex(node => node.key === to)
  const source = nodes[sourceIndex], target = nodes[targetIndex]
  if (!source || !target || targetIndex <= sourceIndex) return
  const outlet = port ?? (source.kind === 'condition' ? 'otherwise' : 'data')
  if (outlet === 'otherwise' && source.kind === 'condition') return { kind: 'otherwise', from: source.stepId!, to: target.stepId ?? null }
  if (outlet === 'next' && source.stepId !== undefined) return { kind: 'next', from: source.stepId, to: target.stepId ?? null }
  if ((outlet === 'data' || source.kind === 'input') && target.kind === 'task' && (source.kind === 'input' || source.kind === 'task')) {
    return { kind: 'input', from: source.kind === 'input' ? 'input' : { stepId: source.stepId! }, to: target.stepId! }
  }
}

export function portHeight(node: CanvasNode, port: PortKind) {
  if ((port === 'data' && node.kind === 'task') || port === 'otherwise') return nodeHeight * 0.76
  return node.kind === 'condition' ? nodeHeight * 0.33 : nodeHeight / 2
}

export function arrange(nodes: CanvasNode[], wires: Wire[], offsets: Record<string, Point>) {
  const position: Record<string, Point> = {}
  const indices = new Map(nodes.map((node, i) => [node.key, i]))
  let x = 0
  for (const [i, node] of nodes.entries()) {
    // Keep the matching path in its own lane before it rejoins the alternate path.
    const inBranch = wires.some(w => w.kind === 'branch' && indices.get(w.from)! < i && i < indices.get(w.to)!)
    position[node.key] = offsets[node.key] ?? { x, y: inBranch ? 66 : 0 }
    x += nodeWidth(node) + 76
  }
  return position
}

export const limitZoom = (zoom: number) => Math.min(2, Math.max(0.16, zoom))
export function zoomAt(view: Viewport, newZoom: number, at: Point): Viewport {
  const zoom = limitZoom(newZoom)
  return { x: at.x - (at.x - view.x) * zoom / view.zoom, y: at.y - (at.y - view.y) * zoom / view.zoom, zoom }
}

export function wireGeometry(wire: Wire, nodes: CanvasNode[], positions: Record<string, Point>) {
  const a = nodes.find(n => n.key === wire.from)!, b = nodes.find(n => n.key === wire.to)!
  const start = { x: positions[a.key]!.x + nodeWidth(a), y: positions[a.key]!.y + portHeight(a, wire.origin?.kind ?? 'data') }
  const end = { x: positions[b.key]!.x, y: positions[b.key]!.y + nodeHeight / 2 }
  const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
  const delta = end.x - start.x
  const halfLabel = Math.max(15, (wire.label?.length ?? 0) * 4 + 4)
  const corridor = { left: middle.x - halfLabel, right: middle.x + halfLabel, y: middle.y }
  if (wire.kind === 'next' && wire.lane === 0 && nodes.indexOf(b) === nodes.indexOf(a) + 1 && delta >= 24) {
    const lead = Math.min(120, delta / 2)
    return { path: `M${start.x},${start.y} C${start.x+lead},${start.y} ${end.x-lead},${end.y} ${end.x},${end.y}`, middle, corridor }
  }
  const overlapping = nodes.filter(n => positions[n.key]!.x < Math.max(start.x, end.x) + 25 &&
    positions[n.key]!.x + nodeWidth(n) > Math.min(start.x, end.x) - 25)
  const below = wire.kind === 'data'
  const rail = below
    ? Math.max(start.y, end.y, ...overlapping.map(n => positions[n.key]!.y + nodeHeight)) + 33 + wire.lane * 40
    : Math.min(start.y, end.y, ...overlapping.map(n => positions[n.key]!.y)) - 33 - wire.lane * 40
  const offset = Math.min(24, Math.max(12, Math.abs(delta) / 4)) + Math.min(wire.lane, 4) * 6
  const first = start.x + offset, last = end.x - offset, sign = last >= first ? 1 : -1
  const corner = Math.min(8, Math.abs(last - first) / 2)
  const v = below ? 1 : -1
  const path = `M${start.x},${start.y} Q${first},${start.y} ${first},${start.y+v*offset} V${rail-v*corner} Q${first},${rail} ${first+sign*corner},${rail} H${last-sign*corner} Q${last},${rail} ${last},${rail-v*corner} V${end.y+v*offset} Q${last},${end.y} ${end.x},${end.y}`
  return { path, middle: { x: middle.x, y: rail }, corridor: { left: Math.min(first,last,corridor.left), right: Math.max(first,last,corridor.right), y:rail } }
}

/** Re-evaluate the space occupied by each route after a card moves, including its label and insertion handle. */
export function routeWires(wires: Wire[], nodes: CanvasNode[], positions: Record<string, Point>) {
  const occupied: { left: number; right: number; y: number }[] = []
  return wires.map(wire => {
    let lane = 0
    let route = wireGeometry(wire, nodes, positions)
    while (occupied.some(space => Math.abs(space.y - route.corridor.y) < 35 &&
      space.left < route.corridor.right + 6 && space.right + 6 > route.corridor.left)) {
      route = wireGeometry({ ...wire, lane: ++lane }, nodes, positions)
    }
    occupied.push(route.corridor)
    return { wire, ...route }
  })
}

export function fitView(nodes: CanvasNode[], positions: Record<string, Point>, wireCenters: Point[], width: number, height: number, initial: boolean): Viewport {
  const left = Math.min(...nodes.map(n => positions[n.key]!.x)) - 28
  const right = Math.max(...nodes.map(n => positions[n.key]!.x + nodeWidth(n))) + 28 + (nodes.length === 1 ? 127 : 0)
  const top = Math.min(...nodes.map(n => positions[n.key]!.y), ...wireCenters.map(p => p.y - 14)) - 25
  const bottom = Math.max(...nodes.map(n => positions[n.key]!.y + nodeHeight), ...wireCenters.map(p => p.y + 12)) + 25
  const fit = Math.min(1, (width - 26) / (right - left), (height - 56) / (bottom - top))
  // Show a short workflow in one view when its inspector opens. Longer flows keep their labels readable.
  const readableZoom = width >= 560 && nodes.length <= 6 ? 0.65 : 0.78
  const zoom = limitZoom(initial ? Math.max(readableZoom, fit) : fit)
  return {
    x: right - left > (width - 26) / zoom ? 16 - left * zoom : (width - (right + left) * zoom) / 2,
    y: (height - (bottom + top) * zoom) / 2 - 14,
    zoom
  }
}

const storageKey = (id: string) => 'faibots.workflow-canvas.v1.' + id
export function readLayout(id?: string): Record<string, Point> {
  if (!id) return {}
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(id)) || '{}') as Record<string, Point>
    return Object.fromEntries(Object.entries(raw).filter(([k, p]) =>
      (k === 'input' || k === 'finish' || k.startsWith('step:')) && p &&
      Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) <= 16000 && Math.abs(p.y) <= 16000))
  } catch { return {} }
}
export function writeLayout(id: string | undefined, value: Record<string, Point>) {
  if (!id) return
  try {
    if (Object.keys(value).length) localStorage.setItem(storageKey(id), JSON.stringify(value))
    else localStorage.removeItem(storageKey(id))
  } catch { /* Private or full storage still supports rearranging the current view. */ }
}
export function copyWorkflowLayout(from: string, to: string) {
  if (from !== to) writeLayout(to, readLayout(from))
}
