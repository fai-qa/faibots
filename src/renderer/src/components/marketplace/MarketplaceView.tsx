import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, BookOpen, Cable, Package, Search, X } from 'lucide-react'
import { run } from '../../store/actions'
import { navigate, useUi, type Route } from '../../store/ui'
import type { VisualStart } from '../../lib/output-options'
import { VisualExportDialog } from '../insights/VisualExportDialog'
import { Button, IconButton } from '../ui/Button'
import { Select } from '../ui/Field'
import { WorkspacePageFrame } from '../workspace/WorkspacePageFrame'
import { ListingCard } from './ListingCard'
import { Setup } from './Setup'
import { groups, search, type Filter, type Focus, type Group, type Listing } from './resources'
import { useListings } from './useListings'

const PAGE_SIZE = 18
const filters: Filter[] = ['All', 'Featured', 'In workspace', 'Needs setup', 'Available']
type Entry = Extract<Route, { kind: 'marketplace' }>
function focusFor(entry?: Entry): Focus | undefined {
  if (entry?.serverId) return { kind: 'server', id: entry.serverId }
  if (entry?.pluginId) return { kind: 'plugin', id: entry.pluginId }
}

export function MarketplaceView() {
  const route = useUi(s => s.route)
  const entry = route.kind === 'marketplace' ? route : undefined
  return <WorkspacePageFrame title="Marketplace">
    <Marketplace key={JSON.stringify(entry)} entry={entry} />
  </WorkspacePageFrame>
}

function Marketplace({ entry }: { entry?: Entry }) {
  const { rows, loading, failures } = useListings()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<Group | 'All'>(entry?.browse ?? 'All')
  const [filter, setFilter] = useState<Filter>('All')
  const [category, setCategory] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [busy, setBusy] = useState(false)
  const [visual, setVisual] = useState<VisualStart>()
  const [focus, show] = useState<Focus | undefined>(() => focusFor(entry))
  const opened = useRef(entry)
  const back = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const origin = useRef<string | null>(null)
  const results = useRef<HTMLUListElement>(null)
  const categories = useMemo(() => [...new Set(rows.filter(row => group === 'All' || row.group === group)
    .map(row => row.category))].sort((a, b) => a.localeCompare(b)), [rows, group])
  const selected = categories.includes(category) ? category : ''
  const matches = useMemo(() => search(rows, query, group, selected, filter), [rows, query, group, selected, filter])
  const arabic = /\p{Script=Arabic}/u.test(query)
  const reset = () => {
    setQuery(''); setGroup('All'); setCategory(''); setFilter('All'); setLimit(PAGE_SIZE)
    input.current?.focus()
  }

  // A picker can reopen the same route after an in-page switch to another
  // resource. Reapply the requested destination without adding a history entry.
  useLayoutEffect(() => {
    if (opened.current === entry) return
    opened.current = entry
    origin.current = null
    setQuery(''); setGroup(entry?.browse ?? 'All'); setCategory(''); setFilter('All'); setLimit(PAGE_SIZE)
    show(focusFor(entry))
    input.current?.focus()
  }, [entry])

  useLayoutEffect(() => {
    if (focus) {
      back.current?.focus()
      back.current?.scrollIntoView?.({ block: 'start' })
    } else if (origin.current) {
      const row = [...(results.current?.querySelectorAll<HTMLButtonElement>('[data-resource]') ?? [])]
        .find(button => button.dataset.resource === origin.current)
      origin.current = null
      ;(row ?? input.current)?.focus()
    } else input.current?.focus()
  }, [focus])

  const review = async (row: Listing) => {
    if (busy) return
    const next = row.destination
    if (next.kind === 'bot') {
      setBusy(true)
      try { await run('marketplace:review', { id: next.id }, 'Could not open the bot review.') }
      finally { setBusy(false) }
    } else if (next.kind === 'visual') {
      setVisual(next.start)
    } else if (next.kind === 'document') {
      useUi.setState({ newFile: next.format })
    } else if (next.kind === 'dashboard') {
      navigate({ kind: 'dashboard' })
    } else if (next.kind === 'workflow') {
      navigate({ kind: 'workflows', workflowId: next.id, reviewRevision: next.revision })
    } else {
      origin.current = row.key
      show(next)
    }
  }

  if (focus) return <div className="space-y-4">
    <button type="button" ref={back} className="inline-flex min-h-8 scroll-mt-3 items-center gap-2 text-ui font-medium text-fg-2 hover:text-fg"
      onClick={() => show(undefined)}><ArrowLeft size={15} />Back to results</button>
    <Setup key={JSON.stringify(focus)} focus={focus} change={show} />
  </div>

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold tracking-tight">Find help for a task</h2>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Manage resources">
        <Button size="sm" variant="ghost" icon={Cable} onClick={() => show({ kind: 'app' })}>Connections</Button>
        <Button size="sm" variant="ghost" icon={Package} onClick={() => show({ kind: 'plugin' })}>Manage plugins</Button>
        <Button size="sm" variant="ghost" icon={BookOpen} onClick={() => show({ kind: 'skill' })}>Manage skills</Button>
      </div>
    </div>
    <div className="flex min-h-11 items-center gap-3 rounded-xl border border-line-strong px-3 focus-within:border-focus focus-within:ring-[3px] focus-within:ring-focus/15">
      <Search className="shrink-0 text-fg-3" size={17} aria-hidden="true" />
      <input ref={input} spellCheck={false} dir="auto" value={query} aria-label="Search marketplace" maxLength={200}
        className="min-w-0 flex-1 bg-transparent py-2 text-[14px] outline-none placeholder:text-fg-3"
        placeholder="Search by name or task, like analyze a spreadsheet"
        onChange={event => { setQuery(event.target.value); setLimit(PAGE_SIZE) }}
        onKeyDown={event => {
          if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) {
            event.stopPropagation(); setQuery(''); setLimit(PAGE_SIZE)
          }
        }} />
      {!!query && <IconButton size="sm" icon={X} label="Clear search" onClick={() => { setQuery(''); setLimit(PAGE_SIZE); input.current?.focus() }} />}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Marketplace sections">
        {(['All', ...groups] as const).map(name => <Button key={name} size="sm" variant={group === name ? 'primary' : 'ghost'} aria-pressed={group === name}
          onClick={() => { setGroup(name); setCategory(''); setLimit(PAGE_SIZE) }}>{name}</Button>)}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Select aria-label="Category" className="min-w-0 max-w-44" value={selected} onChange={e => { setCategory(e.target.value); setLimit(PAGE_SIZE) }}>
          <option value="">All categories</option>
          {categories.map(name => <option key={name} value={name}>{name}</option>)}
        </Select>
        <Select aria-label="Availability" className="max-w-40" value={filter} onChange={e => { setFilter(e.target.value as Filter); setLimit(PAGE_SIZE) }}>
          {filters.map(name => <option key={name} value={name}>{name === 'All' ? 'Any status' : name}</option>)}
        </Select>
      </div>
    </div>
    {failures.map(failure => <p key={failure.label} role="alert" className="text-ui text-fg-2">
      {failure.label} couldn’t load. <button type="button" className="underline" onClick={failure.retry}>Retry</button>
    </p>)}
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-3">
      <span role="status">{loading ? 'Checking this workspace…' : matches.length + (matches.length === 1 ? ' result' : ' results')}</span>
      {(query || group !== 'All' || selected || filter !== 'All') && <button type="button" className="font-medium text-fg-2 hover:underline" onClick={reset}>Clear filters</button>}
    </div>
    {!loading && !matches.length && <div className="space-y-2 py-9 text-center text-ui text-fg-2">
      <h2 className="font-semibold text-fg">No matches in this view</h2>
      <p>Try a shorter task or clear the filters to search across the workspace.</p>
      <Button size="sm" onClick={reset}>Search everything</Button>
    </div>}
    <ul ref={results} aria-label="Marketplace results" className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,294px),1fr))] gap-3">
      {matches.slice(0, limit).map(row => <ListingCard key={row.key} row={row} onSelect={review} busy={busy} arabic={arabic} />)}
    </ul>
    {matches.length > limit && <div className="flex justify-center pb-3">
      <Button onClick={() => setLimit(n => n + PAGE_SIZE)}>Show more · {matches.length - limit} remaining</Button>
    </div>}
    {visual && <VisualExportDialog start={visual} onClose={() => setVisual(undefined)} />}
  </div>
}
