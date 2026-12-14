import { ArrowRight, CheckCheck, CircleDot, MessageCircleQuestion, MessagesSquare } from 'lucide-react'
import { useState } from 'react'
import type { WorkBrief, WorkState } from '@shared/work-brief'
import { formatFull } from '../../lib/format'
import { openBot } from '../../store/actions'
import { navigate } from '../../store/ui'
import { BriefCard } from '../chat/WorkBriefPanel'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { linkClass } from './insight-ui'

const lanes = [
  { id: 'attention', label: 'Needs you', icon: MessageCircleQuestion, color: 'var(--hue-orange-fg)' },
  { id: 'active', label: 'In progress', icon: CircleDot, color: 'var(--hue-blue-fg)' },
  { id: 'closed', label: 'Closed', icon: CheckCheck, color: 'var(--hue-cyan-fg)' }
] as const
type Lane = typeof lanes[number]['id']
const state: Record<WorkState, [Lane, string]> = {
  needs_input: ['attention', 'Answer needed'], review: ['attention', 'Ready for review'],
  active: ['active', 'Working'], waiting: ['active', 'Waiting'],
  accepted: ['closed', 'Accepted'], cancelled: ['closed', 'Cancelled']
}
function readLane(key: string): Lane | 'all' {
  try {
    const saved = localStorage.getItem(key)
    return lanes.find(lane => lane.id === saved)?.id ?? 'all'
  } catch { return 'all' }
}
export function DashboardTaskBoard({ cardId, briefs, primaryId }: { cardId: string; briefs: WorkBrief[]; primaryId?: string }) {
  const key = 'faibots.dashboard.task-lane.' + cardId
  const [filter, setFilter] = useState<Lane | 'all'>(() => readLane(key))
  const [limit, setLimit] = useState(5)
  const [selected, setSelected] = useState('')
  function choose(lane: Lane | 'all') {
    setFilter(lane)
    setLimit(5)
    try { localStorage.setItem(key, lane) } catch { /* The filter remains available for this session. */ }
  }
  const grouped = {
    attention: briefs.filter(brief => state[brief.state][0] === 'attention'),
    active: briefs.filter(brief => state[brief.state][0] === 'active'),
    closed: briefs.filter(brief => state[brief.state][0] === 'closed')
  }
  const visible = filter === 'all' ? [...grouped.attention, ...grouped.active, ...grouped.closed] : grouped[filter]
  const detail = briefs.find(brief => brief.id === selected)
  return <div className="@container space-y-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <p className="text-[12.5px] text-fg-2">Work briefs from your fai chat</p>
      <button className={linkClass} aria-pressed={filter === 'all'} onClick={() => choose('all')}>Show all ({briefs.length})</button>
    </div>
    <div role="group" aria-label="Filter work briefs by state" className="grid grid-cols-3 gap-1.5">
      {lanes.map(({ id, label, icon: Icon, color }) =>
        <button type="button" key={id} aria-pressed={filter === id} aria-label={label + ', ' + grouped[id].length}
          onClick={() => choose(filter === id ? 'all' : id)}
          className={'min-w-0 rounded-lg border bg-pane px-2 py-2 text-left hover:bg-hover @sm:px-3 ' + (filter === id ? 'border-focus' : 'border-line-soft')}>
          <span className="flex items-center gap-2"><Icon aria-hidden size={15} style={{color}} />
            <strong className="text-[20px] font-semibold leading-none tabular-nums">{grouped[id].length}</strong></span>
          <span className="mt-1 block break-words text-[12px] font-medium">{label}</span>
        </button>)}
    </div>
    {visible.length ? <ul className="divide-y divide-line-soft">
      {visible.slice(0, limit).map(brief => <li key={brief.id}>
        <button type="button" onClick={() => setSelected(brief.id)} className="flex w-full items-center gap-2 rounded-control px-1 py-2 text-left hover:bg-hover">
          <span className="min-w-0 flex-1"><span dir="auto" className="block break-words text-[13px] font-medium">{brief.objective}</span>
            <span className="block text-[11.5px] text-fg-2">{state[brief.state][1]}
              {brief.partial && (brief.state === 'review' || brief.state === 'accepted') && ' · Partial result'} · {formatFull(brief.updatedAt)}</span>
          </span><ArrowRight aria-hidden size={14} className="shrink-0 text-fg-3" /></button>
      </li>)}</ul> : <p className="py-1 text-[13px] text-fg-2">{briefs.length ? 'No work briefs in this state.' : 'Ask fai to manage a task. Its work brief will appear here.'}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      {visible.length > limit && <Button size="sm" variant="ghost" onClick={() => setLimit(n => n + 5)}>Show more work briefs</Button>}
      {primaryId && <Button size="sm" icon={MessagesSquare} onClick={() => void openBot(primaryId)}>Open fai chat</Button>}
      <button className={linkClass} onClick={() => navigate({ kind: 'tasks', view: 'activity' })}>All task activity <ArrowRight size={13} className="inline" /></button>
    </div>
    {detail && <Dialog title="Work brief" onClose={() => setSelected('')} footer={<Button size="sm"
      onClick={() => navigate({ kind: 'conversation', id: detail.conversationId })}>Open source chat</Button>}>
      <BriefCard key={detail.id} brief={detail} expanded />
    </Dialog>}
  </div>
}
