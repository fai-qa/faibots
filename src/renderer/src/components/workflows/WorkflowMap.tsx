import { useId } from 'react'
import { Bot, Flag, GitBranch, LogIn, UserCheck, type LucideIcon } from 'lucide-react'
import type { StepReceipt, WorkflowStep } from '@shared/workflows'
import './workflow-map.css'

type MapStep = { id: string; name: string; kind: 'input' | 'finish' | WorkflowStep['kind']; icon: LucideIcon; detail?: string; stepId?: string }
type SequenceLink = { from: string; to: string; label?: string; kind?: 'branch' | 'data'; lane?: number }

export function WorkflowMap({ steps, receipts, select }: { steps: WorkflowStep[]; receipts?: StepReceipt[]; select?: (id: string) => void }) {
  const mapId = useId()
  const nodes: MapStep[] = [{ id: 'input', name: 'Run input', kind: 'input', icon: LogIn }]
  const links: SequenceLink[] = []
  const finish = steps.some(step => step.kind === 'condition' && !step.otherwise)
  const nodeId = (stepId: string) => 'step:' + stepId
  steps.forEach((step, index) => {
    const receipt = receipts?.[index]
    const id = nodeId(step.id)
    const Icon = step.kind === 'task' ? Bot : step.kind === 'review' ? UserCheck : GitBranch
    const role = step.kind === 'task' ? 'Bot task' : step.kind === 'review' ? 'Owner review' : 'Text condition'
    nodes.push({ id, stepId: step.id, name: step.name || role, kind: step.kind, icon: Icon,
      detail: `${index + 1} · ${role}${receipt ? ' · ' + receipt.status : ''}` })
    const previous = steps[index - 1]
    const predecessor = previous ? nodeId(previous.id) : 'input'
    links.push({ from: predecessor, to: id, ...(previous?.kind === 'condition' && { label: previous.otherwise === step.id ? 'Either' : 'Match' }) })
    const source = step.kind === 'task' ? step.source : undefined
    if (source) {
      const inputId = source === 'input' ? 'input' : nodeId(source.stepId)
      if (inputId !== predecessor) links.push({ from: inputId, to: id, kind: 'data', label: source === 'input' ? 'Run input' : 'Selected output' })
    }
    if (step.kind === 'condition' && step.otherwise !== steps[index + 1]?.id && (step.otherwise || index < steps.length - 1)) {
      links.push({ from: id, to: step.otherwise ? nodeId(step.otherwise) : 'finish', kind: 'branch', label: 'No match' })
    }
  })
  if (finish && steps.length) {
    nodes.push({ id: 'finish', name: 'Finish', kind: 'finish', icon: Flag })
    links.push({ from: nodeId(steps.at(-1)!.id), to: 'finish' })
  }
  // Separate overlapping data and alternate paths while sharing lanes for disjoint spans.
  const lanes: number[] = []
  const positions = new Map(nodes.map((node, index) => [node.id, index]))
  const routed = links.filter(link => link.kind && positions.has(link.to)).sort((a, b) => positions.get(a.from)! - positions.get(b.from)!)
  for (const link of routed) {
    const start = positions.get(link.from)!, end = positions.get(link.to)!
    const available = lanes.findIndex(last => last < start)
    link.lane = available < 0 ? lanes.length : available
    lanes[link.lane] = end
  }
  const column = 155, width = nodes.length * column
  const row = 35 + lanes.length * 32, height = row + 91
  return <section className="wf-map" aria-label="Workflow map">
    <h3>Workflow map</h3>
    <div className="wf-map-scroll" tabIndex={0} role="region" aria-label="Scrollable workflow steps">
      <div className="wf-canvas" style={{ width, height }}>
        <svg className="wf-wires" width={width} height={height} aria-hidden="true">
          <defs>{['next', 'branch', 'data'].map(kind => <marker key={kind} id={mapId + kind} markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
            <path className={'wf-tip wf-' + kind} d="M1 1 L6 4 L1 7" />
          </marker>)}</defs>
          {links.map((link, i) => {
            const start = positions.get(link.from), end = positions.get(link.to)
            if (start === undefined || end === undefined) return null
            const from = (start + 0.5) * column, to = (end + 0.5) * column
            const upper = link.lane === undefined ? row : 23 + link.lane * 32
            const path = link.lane === undefined ? `M ${from+25} ${row} H ${to-27}`
              : `M ${from} ${row-24} V ${upper+6} Q ${from} ${upper} ${from+6} ${upper} H ${to-6} Q ${to} ${upper} ${to} ${upper+6} V ${row-26}`
            const kind = link.kind ?? 'next'
            return <g key={i} data-connection={kind}><path className={'wf-line wf-' + kind} d={path} markerEnd={`url(#${mapId}${kind})`} />
              {link.label && <text className={'wf-caption wf-' + kind} x={from + Math.min(to-from, column)/2} y={upper-6} textAnchor="middle">{link.label}</text>}
            </g>
          })}
        </svg>
        <ol className="wf-step-row" aria-label="Execution order" style={{ top: row-21 }}>{nodes.map(node => {
          const Icon = node.icon
          const content = <><span className="wf-symbol"><Icon size={20} aria-hidden="true" /></span>
            <span className="wf-name">{node.name}</span>{node.detail && <span className="wf-detail">{node.detail}</span>}</>
          return <li key={node.id} data-workflow-node={node.kind} title={node.name}>
            {select && node.stepId !== undefined ? <button onClick={() => select(node.stepId!)} aria-label={`Edit ${node.name}`}>{content}</button> : <div>{content}</div>}
          </li>
        })}</ol>
      </div>
    </div>
    <ol className="sr-only" aria-label="Directed connections">{links.map((link, i) => <li key={i}>{nodes[positions.get(link.from)!]?.name} → {nodes[positions.get(link.to)!]?.name}{link.label && ` (${link.label})`}</li>)}</ol>
  </section>
}
