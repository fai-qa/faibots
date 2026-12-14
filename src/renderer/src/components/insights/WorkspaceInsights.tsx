import { FileOutput, FileSpreadsheet, ListFilter, ArrowRight, CalendarClock, ChartColumn, Columns2, Download, Maximize2, MessageSquare, PanelsTopLeft, Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DashboardCard, DashboardContent, DashboardWorkflowReview, LayoutAction } from '@shared/dashboard'
import type { ActivityRecord } from '@shared/activity'
import { errorMessage, invoke } from '../../lib/bridge'
import { formatFull } from '../../lib/format'
import { findDm } from '../../lib/bots'
import { useAsync } from '../../lib/hooks'
import { openBot } from '../../store/actions'
import { useData } from '../../store/data'
import { confirmDialog, navigate, setDraft, toast, useUi } from '../../store/ui'
import { appendLiteral } from '../../lib/composer-draft'
import { activityStateLabel } from '../activity/activity-model'
import { BotAvatar } from '../avatar/BotAvatar'
import { Button, IconButton } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, Select, TextArea, TextInput } from '../ui/Field'
import { DashboardImport } from './DashboardImport'
import { PublishReportDialog, PublishedReportDialog } from './DashboardReport'
import { DashboardChart } from './DashboardChart'
import { DashboardStarter } from './DashboardStarter'
import { starterFields, type StarterKind } from './chart-editor'
import { displayNumber } from './chart-model'
import { DashboardEditor } from './DashboardEditor'
import { DashboardCardGrid } from './DashboardCardGrid'
import { DashboardTaskBoard } from './DashboardTaskBoard'
import { VisualExportDialog, type ChartSource } from './VisualExportDialog'
import { analyzeUsage, chartBuckets } from './insight-model'
import { DailyPlot, InsightPage, linkClass, panel, QueryResult, useInsightRefresh } from './insight-ui'
export { AnalyticsPage } from './AnalyticsPage'

function addToDraft(conversationId: string, text: string) {
  const old = useUi.getState().drafts[conversationId] ?? { text: '', attachmentPaths: [] }
  setDraft(conversationId, appendLiteral(old, text))
}

function AskForCard({ onClose }: { onClose: () => void }) {
  const bots = useData(s => s.bots).filter(bot => !bot.hidden)
  const [botId, setBotId] = useState(bots.find(b => b.isPrimary)?.id ?? bots[0]?.id ?? '')
  const [prompt, setPrompt] = useState('')
  const examples = [
    ['Compare planned and actual', 'Ask me for my categories and the planned and actual figures. Save a grouped comparison chart with both series labeled. Keep unavailable values blank.'],
    ['Measure attainment', 'Ask for my actual result, target and units. Verify the calculation, then save a KPI with a labeled comparison. Explain any missing or zero denominator.'],
    ['Prepare a client report', 'Ask which figures and time period I want to share. Check the totals, save a chart, a KPI and a short explanation, then publish those cards as a report in my local Library.']
  ] as const
  const [busy, setBusy] = useState(false)
  async function prepare() {
    setBusy(true)
    try {
      await openBot(botId)
      const route = useUi.getState().route
      if (route.kind !== 'conversation') return
      const conv = useData.getState().conversations.find(c => c.id === route.id)
      if (conv?.kind !== 'dm' || !conv.botIds.includes(botId)) return
      addToDraft(conv.id, 'Create a dashboard card for this request.\n' + prompt.trim())
      onClose()
    } finally { setBusy(false) }
  }
  return <Dialog title="Create a card with a bot" onClose={onClose} footer={<Button variant="primary" size="sm" disabled={busy || !botId || !prompt.trim()} onClick={() => void prepare()}>Open draft in chat</Button>}>
    <div className="space-y-4"><Field label="Bot"><Select value={botId} onChange={e => setBotId(e.target.value)}>
      {bots.map(bot => <option key={bot.id} value={bot.id}>{bot.name}</option>)}</Select></Field>
      <fieldset><legend className="mb-1.5 text-[12.5px] font-medium text-fg-2">Prompt starters</legend>
        <div className="flex flex-wrap gap-1.5">{examples.map(([name,value]) => <Button size="sm" key={name} onClick={() => setPrompt(previous => previous.trim() ? previous.trim()+'\n\n'+value : value)}>{name}</Button>)}</div>
      </fieldset>
      <Field label="What should the card show?" hint="Your bot can save a note, a number or a chart. Review the request in chat before sending.">
        <TextArea rows={4} maxLength={3000} placeholder="Chart the figures we discussed this week." value={prompt} onChange={e => setPrompt(e.target.value)} />
      </Field></div>
  </Dialog>
}

function WorkRows({ rows, empty }: { rows: ActivityRecord[]; empty: string }) {
  const conversations = useData(s => s.conversations)
  if (!rows.length) return <p className="text-[13px] text-fg-2">{empty}</p>
  return <ul className="divide-y divide-line-soft">
    {rows.map(row => <li key={row.key} className="py-2 first:pt-0 last:pb-0"><div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <div className="min-w-0 break-words text-[13px] font-medium">{row.title}</div>
      {row.conversationId && conversations.some(c => c.id === row.conversationId) && <button className={linkClass} onClick={() => navigate({ kind: 'conversation', id: row.conversationId! })}>Open chat</button>}
    </div><p className="mt-0.5 text-[11.5px] text-fg-2">{activityStateLabel(row.state)} · {formatFull(row.updatedAt)}</p></li>)}
  </ul>
}

export function WorkflowReviewRows({ reviews }: { reviews: DashboardWorkflowReview[] }) {
  const [showAll, setShowAll] = useState(false)
  if (!reviews.length) return null
  const shown = showAll ? reviews : reviews.slice(0, 4)
  return <section aria-label="Workflow reviews" className="space-y-1">
    <p role="status" className="text-[12px] font-semibold text-fg-2">{reviews.length} workflow {reviews.length === 1 ? 'review' : 'reviews'} waiting</p>
    <ul className="divide-y divide-line-soft">{shown.map(review => <li key={review.runId} className="py-1">
      <button type="button" className="block w-full rounded-control px-1 py-1 text-left hover:bg-hover"
        aria-label={`Review ${review.workflowName}, ${review.stepName}`}
        onClick={() => navigate({ kind: 'workflows', workflowId: review.workflowId, runId: review.runId })}>
        <strong className="block break-words text-[13px] font-medium">{review.workflowName}</strong>
        <span className="block break-words text-[12px] text-fg-2">{review.stepName} · {review.webhook ? 'Webhook run' : 'Manual run'}</span>
      </button>
    </li>)}</ul>
    {reviews.length > 4 && <button type="button" className={linkClass} aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
      {showAll ? 'Show fewer workflow reviews' : `Show all ${reviews.length} workflow reviews`}
    </button>}
  </section>
}

export function SavedContent({ content, title }: { content: Exclude<DashboardContent, { kind: 'live' }>; title?: string }) {
  if (content.kind === 'note') return <p className="selectable whitespace-pre-wrap break-words text-[14px] leading-relaxed">{content.text}</p>
  if (content.kind === 'chart') return <DashboardChart chart={content} label={title ?? 'Chart'} />
  const unit = content.unit ?? ''
  const joined = (value: number) => displayNumber(value) + (unit === '%' ? '%' : unit ? ' '+unit : '')
  const baseline = content.comparison
  const diff = baseline ? content.value - baseline.value : undefined
  return <div className="space-y-3">
    <p className="break-words text-[clamp(2.15rem,5vw,3.3rem)] font-semibold leading-none tracking-[-.05em] tabular-nums">
      {displayNumber(content.value)}{unit && <span className={unit === '%' ? 'text-[.68em]' : 'ml-2 text-[.35em] tracking-normal text-fg-2'}>{unit}</span>}</p>
    {baseline && <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[12px]">
      {diff !== undefined && Number.isFinite(diff) && <span className="rounded-control bg-sunken px-2 py-1 font-medium tabular-nums">
        {diff > 0 ? '+' : ''}{displayNumber(diff)}{unit === '%' ? ' pp' : unit ? ' '+unit : ''}</span>}
      <span className="text-fg-2">{baseline.label} · {joined(baseline.value)}</span></div>}
  </div>
}

function CardSource({ card, importCsv, retry, checking }: {
  card: DashboardCard; importCsv: () => void; retry: () => void; checking: boolean
}) {
  const bot = useData(s => card.origin ? s.botMap.get(card.origin.botId) : undefined)
  const chat = useData(s => card.origin ? s.conversations.find(c => c.id === card.origin!.conversationId) : undefined)
  if (card.linkedSource) {
    const source = card.linkedSource
    return <div className="space-y-2 border-t border-line-soft pt-2 text-[12px]">
      <p className="break-words text-fg-2">{source.filename} · Last refreshed {formatFull(source.lastSuccessfulAt)}</p>
      {source.error && <div className="space-y-1" role="alert">
        <p className="break-words text-danger-fg">{source.error}</p>
        <p className="text-fg-2">Showing the last successful import. Restore the file or its columns, then try again.</p>
        <div className="flex flex-wrap gap-3"><button className={linkClass} disabled={checking} onClick={retry}>Retry source</button>
          <button className={linkClass} onClick={importCsv}>Import a different file</button></div>
      </div>}
    </div>
  }
  if (!card.origin) return <p className="text-[11.5px] text-fg-2">Added by you · {formatFull(card.updatedAt)}</p>
  const ask = () => {
    if (!chat || !bot) return
    addToDraft(chat.id, `${chat.kind === 'dm' ? '' : '@' + bot.handle + ' '}Update dashboard card ${card.id} (“${card.title}”) with the latest available information.`)
    navigate({ kind: 'conversation', id: chat.id })
  }
  return <div className="space-y-1"><p className="text-[11.5px] text-fg-2">Saved by {bot?.name ?? 'a removed bot'} · {formatFull(card.updatedAt)}</p>
    <div className="flex flex-wrap gap-x-3">{chat ? <button className={linkClass} onClick={() => navigate({ kind: 'conversation', id: chat.id })}>Open source chat</button>
      : <span className="text-[12px] text-fg-2">Source chat unavailable</span>}
      {chat && bot && chat.botIds.includes(bot.id) && <button className={linkClass} onClick={ask}>Ask for an update</button>}</div></div>
}

export function DashboardPage() {
  const layout = useInsightRefresh('board')
  const live = useInsightRefresh('activity')
  const board = useAsync(() => invoke('dashboard:list', undefined), [layout.version])
  const feeds = new Set(board.data?.flatMap(card => card.content.kind === 'live' ? [card.content.feed] : []))
  const primaryId = useData(s => s.bots.find(bot => bot.isPrimary && !bot.hidden)?.id)
  const primaryChat = useData(s => primaryId ? findDm(s.conversations, primaryId)?.id : undefined)
  const loadTasks = feeds.has('tasks')
  const tasks = useAsync(() => loadTasks && primaryChat ? invoke('work:list', { conversationId: primaryChat }) : Promise.resolve([]), [loadTasks, primaryChat, live.version])
  const loadAttention = feeds.has('attention'), loadActivity = feeds.has('activity'), loadSchedule = feeds.has('schedule'), loadUsage = feeds.has('usage')
  const attention = useAsync(async () => {
    if (!loadAttention) return { records: [], reviews: [] }
    const [activity, reviews] = await Promise.all([invoke('activity:list', { status: 'attention', limit: 4 }), invoke('dashboard:workflow-reviews', undefined)])
    return { records: activity.records, reviews }
  }, [loadAttention, live.version])
  const recent = useAsync(() => loadActivity ? invoke('activity:list', { limit: 4 }) : Promise.resolve({ records: [] }), [loadActivity, live.version])
  const schedule = useAsync(() => loadSchedule ? invoke('routines:list', {}) : Promise.resolve([]), [loadSchedule, live.version])
  const usage = useAsync(() => loadUsage ? invoke('usage:summary', { days: 7 }) : Promise.resolve(undefined), [loadUsage, live.version])
  const [refreshing, setRefreshing] = useState(false)
  const [refreshResult, setRefreshResult] = useState('')
  const checkingFiles = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  async function refresh(manual = true, cardId?: string) {
    if (checkingFiles.current) return
    if (manual && !cardId) live.refresh()
    const linked = board.data?.filter(card => card.linkedSource && (!cardId || card.id === cardId)) ?? []
    if (!linked.length) {
      setRefreshResult('')
      layout.refresh()
      return
    }
    checkingFiles.current = true
    setRefreshing(true)
    setRefreshResult('')
    let updated = 0
    let unchanged = 0
    let stale = 0
    const failed: string[] = []
    try {
      for (const card of linked) {
        if (!mounted.current || (!manual && document.visibilityState !== 'visible')) break
        try {
          const result = await invoke('dashboard:refresh-linked', { id: card.id, updatedAt: card.updatedAt })
          if (result.status === 'updated') updated++
          else if (result.status === 'unchanged') unchanged++
          else if (result.status === 'stale') stale++
          else failed.push(card.title)
        } catch (err) {
          failed.push(card.title + ' (' + errorMessage(err) + ')')
        }
      }
      const count = (value: number) => value + (value === 1 ? ' linked chart' : ' linked charts')
      if (mounted.current && (manual || failed.length)) setRefreshResult([
        updated > 0 && `Updated ${count(updated)}.`,
        unchanged > 0 && `${count(unchanged)} already up to date.`,
        stale > 0 && `${count(stale)} changed during refresh. Refresh again to read the latest version.`,
        failed.length > 0 && 'Couldn’t refresh ' + failed.join(', ') + '. Showing the last saved values.'
      ].filter(Boolean).join(' '))
    } finally {
      checkingFiles.current = false
      if (mounted.current) {
        setRefreshing(false)
        layout.refresh()
      }
    }
  }
  const latestRefresh = useRef(refresh)
  const hasLinkedFiles = board.data?.some(card => card.linkedSource) ?? false
  useEffect(() => { latestRefresh.current = refresh })
  useEffect(() => {
    if (!hasLinkedFiles) return
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void latestRefresh.current(false)
    }, 60_000)
    return () => clearInterval(timer)
  }, [hasLinkedFiles])
  const botMap = useData(s => s.botMap)
  const bots = useData(s => s.bots).filter(bot => !bot.hidden)
  const [category, setCategory] = useState<DashboardContent['kind'] | 'all'>('all')
  const [query, setQuery] = useState('')
  const [importing, setImporting] = useState(false)
  const [visual, setVisual] = useState<ChartSource | 'new'>()
  const [reportCards, setReportCards] = useState<DashboardCard[]>()
  const [reportId, setReportId] = useState('')
  const [edit, setEdit] = useState(false)
  const kinds = [['all','All cards'],['chart','Charts'],['number','Numbers'],['note','Notes'],['live','Live feeds']] as const
  const matches = (card: DashboardCard) => (category === 'all' || card.content.kind === category) &&
    card.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  const [adding, setAdding] = useState(false)
  const [starter, setStarter] = useState<StarterKind>()
  const [editingCard, setEditingCard] = useState<DashboardCard>()
  const [asking, setAsking] = useState(false)
  const [changing, setChanging] = useState(false)
  async function addTaskBoard() {
    if (changing) return
    setChanging(true)
    try {
      await invoke('dashboard:add', { title: 'Task board', content: { kind: 'live', feed: 'tasks' } })
      setCategory('all'); setQuery(''); board.reload()
    } catch (err) { toast(errorMessage(err), 'error') }
    finally { setChanging(false) }
  }
  const change = async (card: DashboardCard, action: LayoutAction) => {
    if (action === 'remove' && !await confirmDialog({ title: 'Remove dashboard card?', body: card.title, confirmLabel: 'Remove', danger: true })) return
    setChanging(true)
    try { await invoke('dashboard:layout', { id: card.id, action }); board.reload() }
    catch (err) { toast(errorMessage(err), 'error') }
    finally { setChanging(false) }
  }
  function cardBody(card: DashboardCard) {
    const content = card.content
    if (content.kind !== 'live') return <><SavedContent content={content} title={card.title} />
      {content.kind === 'chart' && <Button size="sm" icon={Download} aria-label={'Export chart ' + card.title}
        onClick={() => setVisual({ title: card.title, chart: content, link: card.linkedSource ? card : undefined })}>Export chart</Button>}
      <CardSource card={card} importCsv={() => setImporting(true)} retry={() => void refresh(true, card.id)} checking={refreshing} /></>
    switch (content.feed) {
      case 'tasks': return <QueryResult keepLast query={tasks}>{briefs => <DashboardTaskBoard cardId={card.id}
        primaryId={primaryId} briefs={briefs.filter(brief => brief.conversationId === primaryChat)} />}</QueryResult>
      case 'attention': return <><QueryResult keepLast query={attention}>{({ records, reviews }) => <div className="space-y-2">
        <WorkflowReviewRows reviews={reviews} />
        {(records.length > 0 || !reviews.length) && <WorkRows rows={records} empty="Nothing needs review right now." />}
      </div>}</QueryResult><button className={linkClass} onClick={() => navigate({ kind: 'tasks', view: 'activity' })}>View tasks <ArrowRight size={13} className="inline" /></button></>
      case 'activity': return <><QueryResult keepLast query={recent}>{page => <WorkRows rows={page.records} empty="Saved work will appear here after your bots run." />}</QueryResult>
        <button className={linkClass} onClick={() => navigate({ kind: 'tasks', view: 'activity' })}>View tasks <ArrowRight size={13} className="inline" /></button></>
      case 'schedule': return <><QueryResult keepLast query={schedule}>{routines => {
        const next = routines.filter(r => r.enabled && r.nextRunAt !== undefined).sort((a, b) => a.nextRunAt! - b.nextRunAt!).slice(0, 4)
        return next.length ? <ul className="divide-y divide-line-soft">{next.map(r => <li key={r.id} className="py-2 first:pt-0">
          <div className="break-words text-[13px] font-medium">{r.name}</div><div className="mt-0.5 flex items-center gap-1 text-[12px] text-fg-2"><CalendarClock size={12} />
            {formatFull(r.nextRunAt!)} · {botMap.get(r.botId)?.name ?? 'Removed bot'}</div></li>)}</ul> : <p className="text-[13px] text-fg-2">No enabled routines have an upcoming run.</p>
      }}</QueryResult><button className={linkClass} onClick={() => navigate({ kind: 'schedules' })}>View schedules <ArrowRight size={13} className="inline" /></button></>
      case 'usage': return <><QueryResult keepLast query={usage}>{summary => {
        if (!summary) return null
        const report = analyzeUsage(summary, '', 'day')
        return report.total.turns ? <><div className="mb-3 flex items-baseline gap-2"><strong className="text-3xl font-semibold tabular-nums">{report.total.turns.toLocaleString()}</strong><span className="text-[13px] text-fg-2">turns in the last 7 days</span></div>
          <DailyPlot buckets={chartBuckets(report.daily, 'turns')} metric="turns" /></> : <p className="text-[13px] text-fg-2">No model turns recorded in the last 7 days.</p>
      }}</QueryResult><button className={linkClass} onClick={() => navigate({ kind: 'analytics' })}>Open analytics <ArrowRight size={13} className="inline" /></button></>
      case 'team': return <div className="flex flex-wrap gap-2">{bots.map(b => <button key={b.id} className="flex max-w-full items-center gap-2 rounded-control border border-line px-2 py-1.5 text-[13px] hover:bg-hover"
        onClick={() => void openBot(b.id)}><BotAvatar bot={b} size={22} /><span className="truncate">{b.name}</span></button>)}
        {!bots.length && <p className="text-[13px] text-fg-2">No visible bots.</p>}</div>
    }
  }
  return <InsightPage title="Dashboard" refresh={() => void refresh()} refreshing={refreshing}
    refreshHint="Reread linked CSV files, refresh live workspace data and reload saved cards." controls={<>
    <Button size="sm" icon={Pencil} aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? 'Finish editing' : 'Edit layout'}</Button>
    <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Add card</Button>
    <Button size="sm" icon={MessageSquare} variant="primary" disabled={!bots.length} onClick={() => setAsking(true)}>Create with a bot</Button>
  </>}>
    <div className="flex flex-wrap items-center gap-2">
      {board.data && !board.error && !loadTasks && <Button size="sm" icon={PanelsTopLeft} disabled={changing} onClick={() => void addTaskBoard()}>Add task board</Button>}
      <Button size="sm" icon={FileSpreadsheet} onClick={() => setImporting(true)}>Import CSV</Button>
      <Button size="sm" icon={ChartColumn} onClick={() => setVisual('new')}>Charts &amp; diagrams</Button>
      <Button size="sm" icon={FileOutput} disabled={refreshing || !board.data?.some(card => card.content.kind !== 'live' && matches(card)) || !!board.error}
        onClick={() => setReportCards(board.data?.filter(card => card.content.kind !== 'live' && matches(card)) ?? [])}
        >Publish report</Button>
      <button className={linkClass+' ml-auto'} onClick={() => navigate({kind:'library'})}>Open Library <ArrowRight size={13} className="inline" /></button>
    </div>
    {refreshResult && <p role="status" className="text-[12.5px] text-fg-2">{refreshResult}</p>}
    {board.data && !board.error && !board.data.some(card => card.content.kind !== 'live') && <DashboardStarter pick={setStarter} />}
    <QueryResult keepLast query={board}>{cards => cards.length ? <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line pb-3">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter dashboard cards by type"><ListFilter aria-hidden size={15} className="mr-1 text-fg-2" />
          {kinds.map(([kind,label]) => <button type="button" key={kind} aria-pressed={category === kind} onClick={() => setCategory(kind)} className={'rounded-control px-2.5 py-1.5 text-[12.5px] '+(category === kind ? 'bg-active font-semibold text-fg' : 'text-fg-2 hover:bg-hover')}>{label}</button>)}
        </div><TextInput type="search" aria-label="Find cards by title" placeholder="Find a card…" className="max-w-48" value={query} onChange={e => setQuery(e.target.value)} />
      </div>
      {!cards.some(matches) && <div className={panel}><p className="mb-2 text-ui">No cards match these filters.</p><Button size="sm" onClick={() => { setCategory('all'); setQuery('') }}>Clear filters</Button></div>}
      <DashboardCardGrid cards={cards.filter(matches)} edit={edit} changing={changing} body={cardBody} reload={board.reload} editControls={card => <>
          {!card.origin && !card.linkedSource && <IconButton icon={Pencil} label={`Edit ${card.title}`} onClick={() => setEditingCard(card)} />}
          <IconButton icon={card.wide ? Columns2 : Maximize2} label={`Make ${card.title} ${card.wide ? 'narrower' : 'wider'}`} disabled={changing} onClick={() => void change(card, card.wide ? 'narrower' : 'wider')} />
          <IconButton icon={Trash2} tone="danger" label={`Remove ${card.title}`} disabled={changing} onClick={() => void change(card, 'remove')} />
        </>} /></> : <div className={panel}><ChartColumn aria-hidden size={25} className="mb-3 text-accent-fg" /><h2 className="font-medium">Your dashboard is empty</h2><p className="mt-1 text-[13px] text-fg-2">Add a card or ask a bot to create one from your work.</p></div>}</QueryResult>
    {(adding || editingCard || starter) && <DashboardEditor card={editingCard} template={starter ? starterFields(starter) : undefined} onClose={() => { setAdding(false); setEditingCard(undefined); setStarter(undefined) }}
      onSaved={() => { setAdding(false); setEditingCard(undefined); setStarter(undefined); board.reload() }} />}
    {importing && <DashboardImport onClose={() => setImporting(false)} onPublished={() => { setImporting(false); setCategory('all'); setQuery(''); board.reload() }} />}
    {visual && <VisualExportDialog source={visual === 'new' ? undefined : visual} onClose={() => setVisual(undefined)} />}
    {reportCards && <PublishReportDialog cards={reportCards} onClose={() => setReportCards(undefined)} onPublished={id => {setReportCards(undefined); setReportId(id)}} />}
    {reportId && <PublishedReportDialog id={reportId} onClose={() => setReportId('')} />}
    {asking && <AskForCard onClose={() => setAsking(false)} />}
  </InsightPage>
}
