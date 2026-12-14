import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import clsx from 'clsx'
import type { Routine } from '@shared/domain'
import { PAUSE_NOTICE } from '@shared/background-settings'
import { canScheduleOn, describeSchedule, localDateKey as dayKey } from '@shared/routines'
import { useData } from '../../store/data'
import { openSettings, navigate } from '../../store/ui'
import { openBot } from '../../store/actions'
import { invoke } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { modelSetupIssue } from '../../lib/providers'
import { Button, IconButton } from '../ui/Button'
import { Select } from '../ui/Field'
import { RoutineEditor } from '../details/RoutinesTab'
import { calendarDates, plansForDay, type CalendarView } from './calendar'
import { WorkspacePageFrame } from './WorkspacePageFrame'

const clock = (value: number) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const dayLabel = (date: Date) => date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

export function ScheduleView() {
  const bots = useData(s => s.bots), providers = useData(s => s.providers)
  const versions = useData(s => s.versions.routines)
  const paused = useData(s => !!s.settings?.background.routinesPaused)
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer) }, [])
  const [selected, setSelected] = useState(() => new Date(new Date().setHours(0, 0, 0, 0)))
  const [owner, setOwner] = useState('')
  const [view,setView] = useState<CalendarView>('week')
  const [editing, setEditing] = useState<Routine | 'new' | null>(null)
  const routines = useAsync(() => invoke('routines:list', {}), [versions])
  const days = calendarDates(selected,view)
  const from = +days[0]!, last = days[days.length - 1]!
  const to = +new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1)
  const history = useAsync(() => invoke('routines:calendar-history', { from, to, day: +selected, botId: owner || undefined }), [versions, from, to, +selected, owner])
  const bot = bots.find(b => b.id === (editing && editing !== 'new' ? editing.botId : owner)) ?? bots.find(b => b.isPrimary) ?? bots[0]
  const scoped = useMemo(() => (routines.data ?? []).filter(r => !owner || r.botId === owner), [routines.data, owner])
  const plans = days.map(d => plansForDay(d, scoped, now, paused))
  const recordedDays = !history.loading && !history.error && history.data?.day === +selected ? history.data : undefined
  const current = days.findIndex(d => +d === +selected)
  const planned = plans[current] ?? [], recorded = recordedDays?.runs ?? []
  const advance = (offset: number) => setSelected(view==='month'?new Date(selected.getFullYear(),selected.getMonth()+offset,1):
    new Date(selected.getFullYear(),selected.getMonth(),selected.getDate()+offset*(view==='week'?7:1)))
  const period = view === 'month' ? selected.toLocaleDateString(undefined,{month:'long',year:'numeric'}) : view === 'day' ? dayLabel(selected) :
    new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric'}).formatRange(days[0]!,last)
  const upcoming = scoped.filter(r => !paused && r.enabled && r.nextRunAt !== undefined && r.nextRunAt >= now).sort((a,b)=>a.nextRunAt!-b.nextRunAt!).slice(0,5)
  const newOn = (day: Date) => {
    if (!canScheduleOn(day, Date.now())) return
    setSelected(day)
    setEditing('new')
  }
  return <WorkspacePageFrame title="Schedule" action={<Button icon={Plus} size="sm" disabled={!bot || !canScheduleOn(selected, now)} onClick={() => newOn(selected)}>New routine</Button>}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-1">
        <IconButton icon={ChevronLeft} label={'Previous '+view} onClick={() => advance(-1)} />
        <h2 className="min-w-36 text-center text-lg font-semibold">{period}</h2>
        <IconButton icon={ChevronRight} label={'Next '+view} onClick={() => advance(1)} />
        <Button size="sm" variant="ghost" onClick={() => setSelected(new Date(new Date().setHours(0,0,0,0)))}>Today</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2"><div className="flex rounded-lg border border-line-soft p-0.5" role="group" aria-label="Calendar view">
        {(['day','week','month'] as const).map(mode=><button key={mode} aria-pressed={view===mode} className={clsx('rounded-md px-3 py-1.5 text-xs capitalize',view===mode?'bg-active font-semibold text-fg':'text-fg-3 hover:bg-hover')} onClick={()=>setView(mode)}>{mode[0]!.toUpperCase()+mode.slice(1)}</button>)}</div>
      <Select aria-label="Routine owner" value={owner} onChange={e => setOwner(e.target.value)}>
        <option value="">All bots</option>{bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
      </Select></div>
    </div>
    {(routines.error || history.error) && <p role="alert" className="text-ui text-danger-fg">{routines.error || history.error} <button onClick={() => { routines.reload(); history.reload() }}>Retry</button></p>}
    {paused && <p className="text-ui text-warn-fg">{PAUSE_NOTICE} <button className="underline" onClick={() => openSettings('background')}>Background settings</button></p>}
    <p className="text-xs text-fg-3">Local time · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
    <div className="overflow-x-auto rounded-xl border border-line-soft"><div className={clsx('grid gap-px bg-line-soft',view==='day'?'grid-cols-1':'min-w-[630px] grid-cols-7')} aria-label="Routine calendar">
      {days.slice(0, 7).map(d => <span key={+d} className="bg-sidebar py-2 text-center text-[11px] font-semibold text-fg-3">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>)}
      {days.map((d, i) => {
        const plannedCount = plans[i]!.reduce((n, p) => n + p.count, 0), past = recordedDays?.counts[dayKey(d)] ?? 0
        const matches = (recordedDays?.samples ?? []).filter(r=>dayKey(new Date(r.startedAt))===dayKey(d))
        const events = [
          ...matches.map(r=>({key:r.routineId+':'+r.startedAt+':'+r.status,time:r.startedAt,name:scoped.find(item=>item.id===r.routineId)?.name??'Routine run',detail:r.status,planned:false})),
          ...plans[i]!.map(p=>({key:p.routine.id,time:p.first,name:p.routine.name,detail:p.count>1?p.count+' planned':'Scheduled',planned:true}))
        ].sort((a,b)=>a.time-b.time)
        const limit = view==='month'?2:5, hidden = past + plans[i]!.length-Math.min(events.length,limit)
        return <div key={+d} className={clsx('min-w-0 px-1.5 py-1.5',view==='month'?'min-h-24':'min-h-36',
          i===current?'bg-active ring-1 ring-inset ring-focus':'bg-pane',d.getMonth()!==selected.getMonth()&&'text-fg-3')}>
          <div className="mb-1 flex items-center justify-between"><button aria-label={dayLabel(d)+', '+plannedCount+' planned, '+past+' recorded'} aria-pressed={i===current}
            onClick={()=>setSelected(d)} className="rounded px-1.5 py-0.5 text-sm font-semibold hover:bg-hover">{d.getDate()}</button>
            <button aria-label={'New routine on '+dayKey(d)} title={'New routine on '+dayLabel(d)} disabled={!bot || !canScheduleOn(d, now)} onClick={()=>newOn(d)} className="rounded p-1 text-fg-3 enabled:hover:bg-hover disabled:opacity-25"><Plus size={13}/></button></div>
          {events.slice(0,limit).map((event,index)=><button key={event.key+index} aria-label={event.name+', '+clock(event.time)+', '+event.detail}
            title={event.name+' · '+clock(event.time)+' · '+event.detail} onClick={()=>setSelected(d)}
            className={clsx('mb-1 block w-full rounded-md border-l-2 bg-pane px-1.5 py-1 text-left hover:bg-hover',event.planned?'border-accent-fg':'border-line')}>
            <span className="block truncate text-[10px] font-medium text-fg-3">{clock(event.time)} · {event.detail}</span><span className="block text-xs font-medium text-fg line-clamp-2">{event.name}</span>
          </button>)}
          {hidden>0 && <button className="px-1 text-[10px] text-fg-3 underline" onClick={()=>setSelected(d)}>+{hidden} more</button>}
        </div>
      })}
    </div></div>
    {upcoming.length>0 && <section className="space-y-2"><h2 className="text-base font-semibold">Upcoming routines</h2>
      <div className="flex flex-wrap gap-2">{upcoming.map(r=><button key={r.id} onClick={()=>setEditing(r)} className="rounded-lg border border-line-soft px-3 py-2 text-left hover:bg-hover">
        <span className="block text-[11px] text-fg-3">{new Date(r.nextRunAt!).toLocaleString([],{weekday:'short',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span>
        <span className="text-[13px] font-semibold">{r.name}</span></button>)}</div></section>}
    <section className="space-y-2"><h2 className="text-base font-semibold">{dayLabel(selected)}</h2>
      <p className="text-xs text-fg-3">{Intl.DateTimeFormat().resolvedOptions().timeZone} · Future times are planned. Each routine retains its latest 100 runs.</p>
      {!canScheduleOn(selected, now) && <p className="text-xs text-fg-3">Choose a day with time remaining to add a routine.</p>}
      {!planned.length && !recorded.length && !routines.loading && !history.loading && !routines.error && !history.error && <p className="py-2 text-ui text-fg-3">No planned or recorded runs for this day.</p>}
      {planned.map(p => <button key={p.routine.id} className="block w-full rounded-lg border border-line-soft px-3 py-2 text-left text-ui hover:bg-hover" onClick={() => setEditing(p.routine)}>
        <strong>{clock(p.first)}</strong> · {p.routine.name}{p.count > 1 && <span className="text-fg-3"> · {p.count} runs</span>}</button>)}
      {(recordedDays?.counts[dayKey(selected)] ?? 0) > recorded.length && <p className="text-xs text-fg-3">Showing the latest {recorded.length} recorded runs for this day.</p>}
      {recorded.map(run => <button key={run.id} onClick={() => run.conversationId ? navigate({ kind: 'conversation', id: run.conversationId }) : void openBot(run.botId)} className="block w-full rounded-lg border border-line-soft px-3 py-2 text-left text-ui hover:bg-hover">
        {clock(run.startedAt)} · {scoped.find(r => r.id === run.routineId)?.name ?? 'Routine run'} · {run.status}</button>)}
    </section>
    <section className="space-y-2"><h2 className="text-base font-semibold">Manage routines</h2>
      {!scoped.length && !routines.loading && <p className="text-ui text-fg-3">Choose a bot and add a routine to plan its work.</p>}
      {scoped.map(r => <button key={r.id} onClick={() => setEditing(r)} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-control px-2 py-2 text-left text-ui hover:bg-hover">
        <span>{r.name} <span className="text-fg-3">· {bots.find(b => b.id === r.botId)?.name}</span></span>
        <span className="text-xs text-fg-3">{describeSchedule(r.schedule)}{!r.enabled && r.schedule.kind !== 'manual' ? ' · off' : ''}</span></button>)}
    </section>
    {editing && bot && <RoutineEditor key={editing === 'new' ? bot.id : editing.id} bot={bot} routine={editing === 'new' ? undefined : editing} initialDay={editing==='new'?selected:undefined}
      ready={!modelSetupIssue(bot.model, providers)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); routines.reload() }} />}
  </WorkspacePageFrame>
}
