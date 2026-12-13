import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { on } from '../../lib/bridge'
import type { AsyncState } from '../../lib/hooks'
import { Button } from '../ui/Button'
import { DashboardChart } from './DashboardChart'
import type { ChartCard } from './chart-model'
import { dayName, type chartBuckets, type Metric } from './insight-model'

export const metricName: Record<Metric, string> = { turns: 'Model turns', tokens: 'Reported tokens', errors: 'Turn errors', cost: 'Reported cost' }
export const panel = 'min-w-0 rounded-card border border-line bg-elevated p-5'
export const linkClass = 'rounded text-left text-[12.5px] font-medium text-accent-fg hover:underline'

export function useInsightRefresh(source: 'board' | 'activity' | 'usage') {
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion(value => value + 1), [])
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const changed = () => {
      if (timer) return
      timer = setTimeout(() => { timer = undefined; refresh() }, 500)
    }
    const off = source === 'board'
      ? [on('dashboard:changed', changed)]
      : [on('bot:state', ({ state }) => { if (state.phase === 'idle') changed() })]
    if (source === 'activity') off.push(on('work:changed', changed), on('routines:changed', changed), on('workflows:runs-changed', changed))
    // Poll visible data as a backstop after missed events and local date rollovers.
    const poll = source === 'board' ? undefined : setInterval(() => { if (document.visibilityState === 'visible') changed() }, 60_000)
    window.addEventListener('focus', changed)
    return () => { clearInterval(poll); clearTimeout(timer); off.forEach(stop => stop()); window.removeEventListener('focus', changed) }
  }, [refresh, source])
  return { version, refresh }
}

export function InsightPage({ title, controls, children, refresh, refreshHint, refreshing = false }: {
  title: string; controls?: ReactNode; children: ReactNode; refresh: () => void; refreshHint?: string; refreshing?: boolean
}) {
  return <section aria-label={title} className="@container min-w-0 flex-1 overflow-y-auto bg-pane">
    <div className="drag h-8" />
    <div className="mx-auto max-w-[1140px] space-y-5 px-4 pb-10 @md:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-5">
        <h1 className="text-[28px] font-semibold leading-tight tracking-tight">{title}</h1>
        <div className="flex flex-wrap items-center gap-2">{controls}
          <Button size="sm" icon={RefreshCw} onClick={refresh} title={refreshHint} aria-description={refreshHint}
            disabled={refreshing} aria-busy={refreshing} aria-label={`Refresh ${title.toLowerCase()}`}>{refreshing ? 'Refreshing…' : 'Refresh'}</Button>
        </div>
      </header>
      {children}
    </div>
  </section>
}

export function QueryResult<T>({ query, children, keepLast = false }: { query: AsyncState<T>; children: (value: T) => ReactNode; keepLast?: boolean }) {
  if (query.error && keepLast && query.data !== undefined) return <><div role="alert" className="mb-3 text-[12px] text-fg-2">Showing the last loaded data. Refresh failed. {query.error} <button className={linkClass} onClick={query.reload}>Try again</button></div>{children(query.data)}</>
  if (query.error) return <div role="alert" className="space-y-1 text-[13px] text-danger-fg">
    <p>Couldn’t load this data. {query.error}</p><button className={linkClass} onClick={query.reload}>Try again</button>
  </div>
  if (query.data === undefined) return <p role="status" className="text-[13px] text-fg-2">Loading…</p>
  return <>{children(query.data)}</>
}

export function DailyPlot({ buckets, metric }: { buckets: ReturnType<typeof chartBuckets>; metric: Metric }) {
  if (!buckets.length) return <p className="text-[13px] text-fg-2">No dates in this period.</p>
  const spansYears = buckets[0]!.first.slice(0, 4) !== buckets[buckets.length - 1]!.last.slice(0, 4)
  const labels = buckets.map(bucket => bucket.first === bucket.last ? dayName(bucket.first, spansYears) :
    dayName(bucket.first, spansYears) + ' – ' + dayName(bucket.last, spansYears))
  const tokens = metric === 'tokens'
  const chart: ChartCard = { kind: 'chart', chartType: tokens ? 'bar' : 'area',
    seriesName: tokens ? 'Input' : metricName[metric],
    points: buckets.map((b, i) => ({ label: labels[i]!, value: tokens ? b.input : b.value })),
    ...(tokens && { unit: 'tokens', series: [{ name: 'Output', values: buckets.map(b => b.output) }] }),
    ...(metric === 'cost' && { unit: 'USD' })
  }
  return <div className="space-y-2"><DashboardChart chart={chart} label={metricName[metric]} />
    {tokens && buckets.some(b => b.missing) && <p className="text-[11.5px] text-fg-2">Gaps mark unavailable counts. Periods with partial reports show the known tokens.</p>}
  </div>
}
