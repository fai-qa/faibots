import { ExternalLink, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Bot } from '@shared/domain'
import { ACTIVITY_KINDS, ACTIVITY_STATUSES, type ActivityPage, type ActivityQuery, type ActivityRecord } from '@shared/activity'
import type { TaskMetadata, TaskTag } from '@shared/task-metadata'
import { errorMessage, invoke, on } from '../../lib/bridge'
import { useDebounced } from '../../lib/hooks'
import { useData } from '../../store/data'
import { navigate } from '../../store/ui'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'
import { activityStateLabel, EMPTY_ACTIVITY_FILTERS, mergeActivity, readActivityFilters, type ActivityFilters } from './activity-model'
import { ActivityMetadataEditor, ManageTagsDialog, TagLabel } from './ActivityMetadata'

export function ActivityView({ bot }: { bot?: Bot }) {
  const key = `faibots.activity.v1.${bot?.id ?? 'all'}`
  const [filters, setFilters] = useState<ActivityFilters>(() => {
    try { return readActivityFilters(localStorage.getItem(key), !!bot) } catch { return { ...EMPTY_ACTIVITY_FILTERS } }
  })
  const search = useDebounced(filters.search, 250)
  const [records, setRecords] = useState<ActivityRecord[]>([])
  const [before, setBefore] = useState<ActivityPage['before']>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tags, setTags] = useState<TaskTag[]>([]), [tagId, setTagId] = useState('')
  const [metadata, setMetadata] = useState<Record<string, TaskMetadata>>({})
  const [editing, setEditing] = useState<ActivityRecord>(), [manageTags, setManageTags] = useState(false)
  const [metadataVersion, setMetadataVersion] = useState(0), [metadataError, setMetadataError] = useState('')
  const generation = useRef(0)
  const paginated = useRef(false)
  const botMap = useData(s => s.botMap)
  const conversations = useData(s => s.conversations)
  const reload = useRef<() => void>(() => {})

  useEffect(() => {
    try { setFilters(readActivityFilters(localStorage.getItem(key), !!bot)) } catch { setFilters({ ...EMPTY_ACTIVITY_FILTERS }) }
  }, [key, bot?.id])
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(filters)) } catch { /* View filters are optional. Records remain in the database. */ }
  }, [key, filters])

  useEffect(() => {
    let alive = true
    void invoke('activity:tags', undefined).then(value => { if (alive) setTags(value) }, err => { if (alive) setMetadataError(errorMessage(err)) })
    return () => { alive = false }
  }, [metadataVersion])
  useEffect(() => {
    let alive = true
    const load = async () => {
      const batches: Promise<TaskMetadata[]>[] = []
      // Workflow history is retained by the workflow itself. It cannot own tags or links.
      const keys = records.filter(row => row.kind !== 'workflow').map(row => row.key)
      for (let start = 0; start < keys.length; start += 100)
        batches.push(invoke('activity:metadata', { botId: bot?.id, keys: keys.slice(start, start + 100) }))
      const result = (await Promise.all(batches)).flat()
      if (alive) { setMetadata(Object.fromEntries(result.map(item => [item.key, item]))); setMetadataError('') }
    }
    void load().catch(err => { if (alive) setMetadataError(errorMessage(err)) })
    return () => { alive = false }
  }, [records, bot?.id, metadataVersion])

  const workflowOnly = filters.kind === 'workflow'
  const query: ActivityQuery = { botId: bot?.id, includeWorkflowRuns: !bot,
    kind: filters.kind || undefined, status: filters.status || undefined, tagId: tagId || undefined, search, limit: 50 }
  useEffect(() => {
    let alive = true
    const load = async () => {
      const request = ++generation.current
      setLoading(true); setError('')
      try {
        const page = await invoke('activity:list', query)
        if (alive && request === generation.current) { setRecords(page.records); setBefore(page.before) }
      } catch (err) { if (alive && request === generation.current) setError(errorMessage(err)) }
      finally { if (alive && request === generation.current) setLoading(false) }
    }
    setRecords([]); setBefore(undefined); paginated.current = false
    reload.current = () => { paginated.current = false; void load() }
    void load()
    let timer: ReturnType<typeof setTimeout> | undefined
    const changed = () => { clearTimeout(timer); timer = setTimeout(() => { if (!paginated.current) void load() }, 300) }
    const off = [on('work:changed', changed), on('routines:changed', changed), on('conv:entry', changed), on('bot:state', changed)]
    if (!bot) off.push(on('workflows:runs-changed', changed), on('workflows:changed', changed))
    const interval = setInterval(() => { if (!paginated.current && document.visibilityState !== 'hidden') void load() }, 15_000)
    return () => { alive = false; generation.current++; clearTimeout(timer); clearInterval(interval); off.forEach(fn => fn()) }
    // The request is determined by these scalar values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot?.id, filters.kind, filters.status, tagId, search])

  const loadMore = async () => {
    if (!before || loading) return
    paginated.current = true
    const request = ++generation.current
    setLoading(true); setError('')
    try {
      const page = await invoke('activity:list', { ...query, before })
      if (request === generation.current) { setRecords(rows => mergeActivity(rows, page.records)); setBefore(page.before) }
    } catch (err) { if (request === generation.current) setError(errorMessage(err)) }
    finally { if (request === generation.current) setLoading(false) }
  }
  return <section aria-label={bot ? `${bot.name} activity` : 'Activity'} className="space-y-4 p-4">
    <div className="flex items-start justify-between gap-3"><div><h2 className="text-[15px] font-semibold">Activity</h2>
      <p className="mt-1 text-[12px] text-fg-3">{bot ? 'Open a chat to review or stop current work.' :
        'Open a chat or a saved workflow run to review progress.'}</p></div>
      <Button size="sm" icon={RefreshCw} disabled={loading} onClick={() => reload.current()}>Refresh</Button></div>
    <div className="grid grid-cols-2 gap-2">
      <Field label="Activity type"><Select value={filters.kind} onChange={e => {
        const kind = e.target.value as ActivityFilters['kind']
        if (kind === 'workflow') setTagId('')
        setFilters({ ...filters, kind })
      }}>
        <option value="">All types</option>{ACTIVITY_KINDS.filter(kind => !bot || kind !== 'workflow').map(kind =>
          <option key={kind} value={kind}>{kind === 'work' ? 'Work briefs' : kind === 'turn' ? 'Model turns' :
            kind === 'workflow' ? 'Workflow runs' : `${kind[0]!.toUpperCase()}${kind.slice(1)}s`}</option>)}</Select></Field>
      <Field label="Recorded status"><Select value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value as ActivityFilters['status'] })}>
        <option value="">All statuses</option>{ACTIVITY_STATUSES.map(status => <option key={status} value={status}>{status === 'attention' ? 'Needs attention' : status[0]!.toUpperCase() + status.slice(1)}</option>)}</Select></Field>
    </div>
    {workflowOnly ? <p className="text-[12px] text-fg-3">Each workflow keeps its latest 30 runs, including step tests. Deleting a workflow removes its history.</p> :
      <div className="flex items-end gap-2"><Field label="Tag" className="min-w-0 flex-1"><Select value={tagId} onChange={e => setTagId(e.target.value)}><option value="">All tags</option>{tags.map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}</Select></Field>
        <Button size="sm" onClick={() => setManageTags(true)}>Manage tags</Button></div>}
    <TextInput aria-label="Search activity" placeholder="Search activity" maxLength={200} value={filters.search} onChange={e => setFilters({ ...filters, search: e.target.value })} />
    {error && <p role="alert" className="text-[12px] text-danger-fg">Couldn’t load activity: {error}</p>}
    {metadataError && <p role="alert" className="text-[12px] text-danger-fg">Couldn’t load activity labels: {metadataError}</p>}
    {!loading && !error && !records.length && <p className="rounded-lg border border-line-soft p-5 text-center text-[13px] text-fg-3">No recorded activity matches these filters.</p>}
    <ul className="space-y-2" aria-busy={loading}>{records.map(row => <li key={row.key} className="space-y-2 rounded-lg border border-line-soft p-3">
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="break-words text-[13px] font-medium">{row.title}</p>
        <p className="text-[11.5px] text-fg-3">{row.workflow ?
          <>Workflow · Version {row.workflow.revision} · {row.workflow.origin === 'test' ? 'Step test' : row.workflow.origin === 'webhook' ? 'Incoming event' : 'Manual run'} · {row.id.slice(0, 8)}</> :
          <>{row.kind} · {row.botId ? botMap.get(row.botId)?.name ?? 'Deleted bot' : 'faibots'}</>} · {row.workflow && 'Updated '}<time dateTime={new Date(row.updatedAt).toISOString()}>{new Date(row.updatedAt).toLocaleString()}</time></p></div>
        {row.workflow && <Button size="sm" icon={ExternalLink} aria-label={`${row.state === 'waiting' ? 'Review run' : 'Open run'} ${row.title} ${row.id.slice(0, 8)}`}
          onClick={() => navigate({ kind: 'workflows', workflowId: row.workflow!.id, runId: row.id })}>
          {row.state === 'waiting' ? 'Review run' : 'Open run'}</Button>}
        {row.conversationId && conversations.some(c => c.id === row.conversationId) && <Button size="sm" icon={ExternalLink} onClick={() => navigate({ kind: 'conversation', id: row.conversationId! })}>Open chat</Button>}</div>
      <p className={`text-[12px] font-medium ${row.status === 'attention' ? 'text-danger-fg' : 'text-fg-2'}`}>{row.workflow && row.state === 'waiting' ? 'Awaiting your review' : activityStateLabel(row.state)}</p>
      {!row.workflow && <div className="flex flex-wrap items-center gap-1.5">{metadata[row.key]?.tags.map(tag => <TagLabel key={tag.id} tag={tag} />)}
        {metadata[row.key]?.pullRequests.map(pr => <a key={pr.id} className="rounded border border-line-soft px-1.5 py-0.5 text-[11px] underline" href={pr.url} target="_blank" rel="noreferrer">{pr.title || 'Pull request'}{pr.number ? ` #${pr.number}` : ''} · {pr.status}</a>)}
        <Button size="sm" variant="ghost" disabled={!metadata[row.key]} onClick={() => setEditing(row)}>Edit tags & links</Button></div>}
      {row.summary && <details className="text-[12px] text-fg-3"><summary className="cursor-pointer">Details</summary><p className="mt-2 whitespace-pre-wrap break-words">{row.summary}</p></details>}
    </li>)}</ul>
    {loading && <p role="status" className="text-[12px] text-fg-3">Loading activity…</p>}
    {before && <Button disabled={loading} onClick={() => void loadMore()}>Load older activity</Button>}
    {paginated.current && <p className="text-[11.5px] text-fg-3">Automatic refresh is paused while viewing older records. Refresh to return to the latest activity.</p>}
    {manageTags && <ManageTagsDialog tags={tags} onClose={() => setManageTags(false)} onChanged={() => { setMetadataVersion(v => v + 1); setTagId(''); reload.current() }} />}
    {editing && metadata[editing.key] && <ActivityMetadataEditor row={editing} botId={bot?.id} metadata={metadata[editing.key]!} tags={tags} onClose={() => setEditing(undefined)} onSaved={value => { setMetadata(rows => ({ ...rows, [value.key]: value })); if (tagId) reload.current() }} />}
  </section>
}
