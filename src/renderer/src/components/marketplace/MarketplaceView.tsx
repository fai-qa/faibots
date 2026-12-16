import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, BookOpen, Bot, Cable, ChevronDown, ListFilter, Package, RefreshCw, Search, X } from 'lucide-react'
import clsx from 'clsx'
import { run } from '../../store/actions'
import { navigate, useUi, type Route } from '../../store/ui'
import type { VisualStart } from '../../lib/output-options'
import { VisualExportDialog } from '../insights/VisualExportDialog'
import { Button, IconButton } from '../ui/Button'
import { Select } from '../ui/Field'
import { Menu, type MenuEntry } from '../ui/Popover'
import { DirectoryResults } from './DirectoryResults'
import { Setup } from './Setup'
import { inScope, search, type Filter, type Focus, type Listing, type Scope } from './resources'
import { useListings } from './useListings'

const filters: Filter[] = ['All', 'Featured', 'In workspace', 'Needs setup', 'Available']
const tabs: Scope[] = ['All', 'Plugins & apps', 'Skills', 'Bots', 'Workflows']
type Entry = Extract<Route, { kind: 'marketplace' }>
function focusFor(entry?: Entry): Focus | undefined {
  if (entry?.serverId) return { kind: 'server', id: entry.serverId }
  if (entry?.pluginId) return { kind: 'plugin', id: entry.pluginId }
}

function MenuButton({ title, items }: { title: 'Add' | 'Manage'; items: MenuEntry[] }) {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<DOMRect>()
  return <>
    <button ref={button} type="button" aria-haspopup="menu" aria-expanded={!!anchor}
      className={clsx('inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-ui font-medium',
        title === 'Add' ? 'bg-ink text-on-ink hover:opacity-90' : 'text-fg-2 hover:bg-hover hover:text-fg')}
      onClick={event => setAnchor(anchor ? undefined : event.currentTarget.getBoundingClientRect())}>
      {title}<ChevronDown size={15} aria-hidden="true" />
    </button>
    {anchor && <Menu anchor={anchor} trigger={button.current} placement="bottom-end" items={items}
      onClose={() => { setAnchor(undefined); button.current?.focus() }} />}
  </>
}

export function MarketplaceView() {
  const route = useUi(s => s.route)
  const entry = route.kind === 'marketplace' ? route : undefined
  return <section aria-label="Marketplace" className="scroll-y h-full min-w-0 flex-1 bg-pane text-fg">
    <Marketplace key={JSON.stringify(entry)} entry={entry} />
  </section>
}

function Marketplace({ entry }: { entry?: Entry }) {
  const { rows, loading, failures, reload } = useListings()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<Scope>(entry?.browse ?? 'All')
  const [filter, setFilter] = useState<Filter>('All')
  const [category, setCategory] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [visual, setVisual] = useState<VisualStart>()
  const [focus, show] = useState<Focus | undefined>(() => focusFor(entry))
  const opened = useRef(entry)
  const back = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const origin = useRef<string | null>(null)
  const results = useRef<HTMLDivElement>(null)
  const categories = useMemo(() => [...new Set(rows.filter(row => inScope(row.group, group))
    .map(row => row.category))].sort((a, b) => a.localeCompare(b)), [rows, group])
  const selected = categories.includes(category) ? category : ''
  const matches = useMemo(() => search(rows, query, group, selected, filter), [rows, query, group, selected, filter])
  const filtered = !!selected || filter !== 'All'
  const searching = !!query.trim() || filtered
  const showCount = searching || group !== 'All' && group !== 'Plugins & apps'
  const incomplete = failures.length > 0
  const count = matches.length + (matches.length === 1 ? ' result' : ' results')
  const combined = group === 'Apps' || group === 'Plugins' || group === 'Plugins & apps'
  const changeGroup = (scope: Scope) => {
    setGroup(scope)
    setCategory('')
    setFilter('All')
  }
  const reset = () => {
    setQuery(''); changeGroup('All'); setFilterOpen(false)
    input.current?.focus()
  }

  // A picker can reopen the same route after an in-page switch to another
  // resource. Reapply the requested destination without adding a history entry.
  useLayoutEffect(() => {
    if (opened.current === entry) return
    opened.current = entry
    origin.current = null
    setQuery(''); changeGroup(entry?.browse ?? 'All'); setFilterOpen(false)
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

  return <div className="mx-auto w-full max-w-[1100px] px-5 py-6 sm:px-8">
    {focus && <div className="space-y-4">
      <button type="button" ref={back} className="inline-flex min-h-8 scroll-mt-6 items-center gap-2 text-ui font-medium text-fg-2 hover:text-fg"
        onClick={() => show(undefined)}><ArrowLeft size={15} />Back to results</button>
      <Setup key={JSON.stringify(focus)} focus={focus} change={show} />
    </div>}

    <div ref={results} hidden={!!focus} className="@container">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-4">
        <h1 className="mr-auto text-[25px] font-semibold tracking-tight">Marketplace</h1>
        <div className="flex min-h-9 min-w-0 flex-1 basis-52 items-center gap-2 rounded-full border border-line-strong px-3 focus-within:border-fg-3 sm:max-w-72">
          <Search className="shrink-0 text-fg-3" size={16} aria-hidden="true" />
          <input ref={input} spellCheck={false} dir="auto" value={query} aria-label="Search marketplace" maxLength={200}
            className="min-w-0 flex-1 bg-transparent py-1 text-ui outline-none placeholder:text-fg-3"
            placeholder={group === 'All' ? 'Search marketplace' : 'Search ' + group.toLowerCase()}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Escape' && query && !event.nativeEvent.isComposing) {
                event.stopPropagation(); setQuery('')
              }
            }} />
          {!!query && <IconButton size="sm" icon={X} label="Clear search" onClick={() => { setQuery(''); input.current?.focus() }} />}
        </div>
        <div className="flex items-center gap-2">
          <IconButton icon={RefreshCw} label="Refresh marketplace" disabled={loading} onClick={reload} />
          <MenuButton title="Add" items={[
            { label: 'Connect an app', icon: Cable, onSelect: () => show({ kind: 'app' }) },
            { label: 'Import a plugin bundle', icon: Package, onSelect: () => show({ kind: 'plugin', importing: true }) },
            { label: 'Add a skill', icon: BookOpen, onSelect: () => show({ kind: 'skill' }) },
            { label: 'Create a bot', icon: Bot, onSelect: () => useUi.setState({ newBotOpen: true }) },
            'separator',
            { label: 'Add MCP server', icon: Cable, onSelect: () => show({ kind: 'connections', tab: 'advanced' }) }
          ]} />
        </div>
      </header>
      <div className="mt-4 mb-5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Marketplace sections">
          {tabs.map(name => {
            const active = group === name || name === 'Plugins & apps' && combined
            return <button key={name} type="button" aria-pressed={active} onClick={() => changeGroup(name)}
              className={clsx('min-h-9 rounded-full px-2 text-ui font-medium @min-[650px]:px-3.5',
                active ? 'bg-active text-fg' : 'text-fg-3 hover:bg-hover hover:text-fg')}>
              {name === 'All' ? 'Discover' : name}
            </button>
          })}
        </div>
        <div className="flex items-center gap-2">
          <MenuButton title="Manage" items={[
            { label: 'Your connections', icon: Cable, onSelect: () => show({ kind: 'connections', tab: 'connected' }) },
            { label: 'Manage plugins', icon: Package, onSelect: () => show({ kind: 'plugin' }) },
            { label: 'Manage skills', icon: BookOpen, onSelect: () => show({ kind: 'skill' }) }
          ]} />
          <span className="h-4 w-px bg-line-strong" />
          <IconButton icon={ListFilter} label="Filter marketplace" active={filtered || filterOpen}
            aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)} />
        </div>
      </div>
      {(combined || filterOpen) && <div className="mb-4 flex flex-wrap items-center gap-2">
        {combined && <Select aria-label="Resource type" className="max-w-44" value={group}
          onChange={e => changeGroup(e.target.value as Scope)}>
          <option value="Plugins & apps">Plugins &amp; apps</option>
          <option>Apps</option><option>Plugins</option>
        </Select>}
        {filterOpen && <>
          <Select aria-label="Category" className="min-w-0 max-w-44" value={selected} onChange={e => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {categories.map(name => <option key={name} value={name}>{name}</option>)}
          </Select>
          <Select aria-label="Availability" className="max-w-40" value={filter} onChange={e => setFilter(e.target.value as Filter)}>
            {filters.map(name => <option key={name} value={name}>{name === 'All' ? 'Any status' : name}</option>)}
          </Select>
        </>}
      </div>}
      {failures.map(failure => <p key={failure.label} role="alert" className="mb-3 text-ui text-fg-2">
        {failure.label} couldn’t load. {failure.label === 'Connections' && 'Refresh to see apps, plugins and workflows. '}
        <button type="button" className="underline" onClick={failure.retry}>Retry</button>
      </p>)}
      <div className={showCount ? 'mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-3' : 'sr-only'}>
        <span role="status">{loading ? 'Checking this workspace…' : incomplete ? 'Results may be incomplete.' : count}</span>
        {showCount && <button type="button" className="font-medium text-fg-2 hover:underline" onClick={reset}>Clear filters</button>}
      </div>
      {!loading && !incomplete && !matches.length && <div className="space-y-2 py-9 text-center text-ui text-fg-2">
        <h2 className="font-semibold text-fg">No matches in this view</h2>
        <p>Try a shorter task or clear the filters to search across the workspace.</p>
        <Button size="sm" onClick={reset}>Search everything</Button>
      </div>}
      <DirectoryResults key={JSON.stringify([group, query, selected, filter])} rows={matches} browse={searching ? undefined : group}
        onSelect={review} busy={busy} arabic={/\p{Script=Arabic}/u.test(query)} />
    </div>
    {visual && <VisualExportDialog start={visual} onClose={() => setVisual(undefined)} />}
  </div>
}
