import { useMemo, useState } from 'react'
import { Activity, CircleAlert, Coins, Layers3 } from 'lucide-react'
import type { UsageSummary } from '@shared/domain'
import { invoke } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { billingFor, BILLING_LABELS } from '../../lib/providers'
import { useData } from '../../store/data'
import { Button } from '../ui/Button'
import { Field, Select } from '../ui/Field'
import { Segmented } from '../ui/Toggle'
import { analyzeUsage, chartBuckets, dayName, metricValue, type Breakdown, type Metric } from './insight-model'
import { DailyPlot, InsightPage, metricName, panel, QueryResult, useInsightRefresh } from './insight-ui'
import './analytics.css'

function useUsageView() {
  const [bot, setBot] = useState('')
  const [breakdown, setBreakdown] = useState<Breakdown>('model')
  const [metric, setMetric] = useState<Metric>('turns')
  return { bot, setBot, breakdown, setBreakdown, metric, setMetric }
}

export function AnalyticsPage() {
  const [days, setDays] = useState('7')
  const view = useUsageView()
  const { version, refresh } = useInsightRefresh('usage')
  return <InsightPage title="Analytics" refresh={refresh} controls={<Select aria-label="Analytics period" value={days} onChange={e => setDays(e.target.value)}>
    <option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option>
    <option value="90">Last 90 days</option><option value="365">Last 365 days</option>
  </Select>}>
    <AnalyticsQuery key={days} days={Number(days)} version={version} view={view} />
  </InsightPage>
}

function AnalyticsQuery({ days, version, view }: { days: number; version: number; view: ReturnType<typeof useUsageView> }) {
  const data = useAsync(() => invoke('usage:summary', { days }), [days, version])
  return <QueryResult query={data} keepLast>{summary => <UsageReport summary={summary} view={view} />}</QueryResult>
}

export function UsageDetails({ summary }: { summary: UsageSummary }) {
  const view = useUsageView()
  return <UsageReport summary={summary} view={view} />
}

function currency(value: number) {
  return value.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: value > 0 && value < 0.01 ? 10 : 4 })
}

function removedBotLabel(id: string) {
  // Keep the same short reference when the reporting period changes, including for legacy IDs.
  let hash = 2166136261
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
  return 'Removed bot · ' + (hash >>> 0).toString(36).toUpperCase()
}

function UsageReport({ summary, view }: { summary: UsageSummary; view: ReturnType<typeof useUsageView> }) {
  const bots = useData(s => s.botMap)
  const providers = useData(s => s.providers)
  const providerTests = useData(s => s.providerTests)
  const { bot, setBot, breakdown, setBreakdown, metric, setMetric } = view
  const [limit, setLimit] = useState(20)
  const report = useMemo(() => analyzeUsage(summary, bot, breakdown), [summary, bot, breakdown])
  const measured = useMemo(() => analyzeUsage(summary, bot, 'model').groups, [summary, bot])
  const buckets = useMemo(() => chartBuckets(report.daily, metric), [report, metric])
  const botIds = [...new Set([...summary.rows.map(row => row.botId), ...(bot ? [bot] : [])])].sort()
  const botLabels = new Map<string, string>()
  const removedCounts = new Map<string, number>()
  for (const id of botIds) {
    const name = bots.get(id)?.name
    if (name) { botLabels.set(id, name); continue }
    const label = removedBotLabel(id)
    const count = (removedCounts.get(label) ?? 0) + 1
    removedCounts.set(label, count)
    botLabels.set(id, count === 1 ? label : label + ' (' + count + ')')
  }
  const botLabel = (id: string) => botLabels.get(id)!
  botIds.sort((a, b) => botLabel(a).localeCompare(botLabel(b)))
  const { total } = report
  const tokens = metricValue(total, 'tokens')
  const cost = total.costTicks === undefined ? null : metricValue(total, 'cost')
  const automatic = total.automatic.toLocaleString()
  const categories = [
    { id: 'turns' as const, icon: Activity, value: total.turns.toLocaleString(), detail: automatic + ' automatic' },
    { id: 'tokens' as const, icon: Layers3, value: tokens === null ? 'Unknown' : tokens.toLocaleString(),
      detail: tokens === null ? 'No token receipt' : total.input.toLocaleString() + ' in · ' + total.output.toLocaleString() + ' out' +
        (total.unreported || total.partial ? ' (partial)' : '') },
    { id: 'cost' as const, icon: Coins, value: cost === null ? 'Unavailable' : currency(cost),
      detail: cost === null ? 'No USD cost receipt' : (total.costTurns ?? 0).toLocaleString() + ' of ' + total.turns.toLocaleString() + ' turns reported USD' },
    { id: 'errors' as const, icon: CircleAlert, value: total.errors.toLocaleString(),
      detail: total.turns ? ((total.errors / total.turns) * 100).toLocaleString(undefined, { maximumFractionDigits: 1 }) + '% of turns' : 'No recorded turns' }
  ]
  function modelLabels(key: string) {
    const [providerId, modelId] = JSON.parse(key) as [string, string]
    const provider = providers.find(item => item.id === providerId)
    return { name: modelId || 'Unspecified model', connection: provider?.label || 'Unknown provider',
      billing: provider ? BILLING_LABELS[billingFor(provider, providerTests[provider.id]?.billing)].label : undefined }
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h2 className="text-[19px] font-semibold tracking-tight">Workspace usage</h2>
        <p className="mt-1 text-[12px] text-fg-2">{new Date(summary.from).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} – {new Date(summary.to - 1).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} · On this device</p>
      </div>
      <Field label="Bot" className="w-48 max-w-full"><Select value={bot} onChange={e => { setBot(e.target.value); setLimit(20) }}>
        <option value="">All bots</option>{botIds.map(id => <option key={id} value={id}>{botLabel(id)}</option>)}
      </Select></Field>
    </div>
    <div className="analytics-metrics" role="group" aria-label="Chart metric shortcuts">
      {categories.map(({ id, value, detail, icon: Icon }) => <button key={id} type="button" className="analytics-metric"
        aria-pressed={metric === id} aria-label={'Chart ' + metricName[id]} onClick={() => setMetric(id)}>
        <span className="analytics-metric-name"><Icon size={15} aria-hidden="true" />{metricName[id]}</span>
        <strong>{value}</strong><span className="analytics-metric-detail">{detail}</span>
      </button>)}
    </div>
    {total.turns === 0 ? <section className={panel}><h2 className="font-medium">No model activity in this period</h2>
      <p className="mt-1 text-[13px] text-fg-2">Usage appears after a bot reaches a model. Choose another period or bot to see earlier work.</p></section> : <>
      <div className="analytics-charts">
        <section className={panel}><div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[16px] font-semibold">Activity over time</h2>
          <Select aria-label="Chart metric" value={metric} onChange={e => setMetric(e.target.value as Metric)}>
            {Object.entries(metricName).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </Select></div>
          {metric === 'cost' && cost === null
            ? <p className="analytics-chart-empty">No USD cost receipts in this period.</p>
            : <DailyPlot buckets={buckets} metric={metric} />}
        </section>
        <section className={panel}><h2 className="text-[16px] font-semibold">Most-used models</h2>
          <p className="mt-1 text-[12px] text-fg-2">Share of recorded turns</p>
          <ol className="analytics-ranking">{measured.slice(0, 5).map(([key, group]) => {
            const model = modelLabels(key)
            const share = Math.round(group.turns / total.turns * 100)
            return <li key={key}><div><strong>{model.name}</strong><span>{group.turns.toLocaleString()}</span></div>
              <div className="analytics-rank-track" aria-hidden="true"><i style={{ width: (group.turns / total.turns * 100) + '%' }} /></div>
              <div className="text-fg-2"><span>{model.connection}</span><span>{share}%</span></div>
            </li>
          })}</ol>
        </section>
      </div>
      <section className={panel}><div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold">Usage breakdown</h2>
        <Segmented label="Group usage by" value={breakdown} size="sm" onChange={value => { setBreakdown(value); setLimit(20) }}
          options={[{ value: 'model', label: 'Model' }, { value: 'bot', label: 'Bot' }, { value: 'day', label: 'Day' }]} />
      </div>
        <div className="overflow-x-auto"><table className="analytics-table" aria-label="Usage breakdown">
          <thead><tr>{[breakdown === 'bot' ? 'Bot' : breakdown === 'day' ? 'Day' : 'Model / provider', 'Turns', 'Automatic', 'Input tokens', 'Output tokens', 'Reported cost', 'Errors'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{report.groups.slice(0, limit).map(([key, group]) => {
            const unknown = metricValue(group, 'tokens') === null
            const count = (value: number) => unknown ? 'Unknown' : value.toLocaleString() + (group.unreported || group.partial ? ' (partial)' : '')
            const model = breakdown === 'model' ? modelLabels(key) : undefined
            const groupCost = metricValue(group, 'cost')
            const incomplete = (group.costTurns ?? 0) < group.turns || !!group.partialCost
            return <tr key={key}><th scope="row">{model?.name ?? (breakdown === 'bot' ? botLabel(key) : dayName(key))}
              {model && <small>{model.connection}{model.billing && ' · Current route: ' + model.billing}</small>}</th>
              <td>{group.turns.toLocaleString()}</td><td>{group.automatic.toLocaleString()}</td>
              <td>{count(group.input)}</td><td>{count(group.output)}</td>
              <td>{groupCost === null ? 'Unavailable' : currency(groupCost) + (incomplete ? ' (partial)' : '')}</td><td>{group.errors.toLocaleString()}</td>
            </tr>
          })}</tbody>
        </table></div>
        {limit < report.groups.length && <Button size="sm" className="mt-3" onClick={() => setLimit(n => n + 20)}>Show more rows</Button>}
      </section>
    </>}
    <div className="analytics-notes">
      {total.unreported > 0 && <p>Token usage was unavailable for {total.unreported.toLocaleString()} of {total.turns.toLocaleString()} turns.</p>}
      {total.partial > 0 && <p>Providers supplied part of the token count for {total.partial.toLocaleString()} turns. Totals include the reported portion.</p>}
      {total.legacy > 0 && <p>Historical Codex records include {total.legacy.toLocaleString()} turns whose counts may include earlier turns.</p>}
      {total.costTicks !== undefined && (!!total.partialCost || (total.costTurns ?? 0) < total.turns) && <p>Reported cost is a subtotal. Some requests have no USD receipt.</p>}
      <p>Cost comes from USD amounts reported by providers. Check your provider account for subscription fees and invoices.</p>
    </div>
  </div>
}
