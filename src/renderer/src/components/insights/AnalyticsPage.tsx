import { useMemo, useState } from 'react'
import type { UsageSummary } from '@shared/domain'
import { invoke } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { useData } from '../../store/data'
import { Button } from '../ui/Button'
import { Field, Select } from '../ui/Field'
import { Segmented } from '../ui/Toggle'
import { analyzeUsage, chartBuckets, dayName, metricValue, type Breakdown, type Metric } from './insight-model'
import { DailyPlot, InsightPage, metricName, panel, QueryResult, useInsightRefresh } from './insight-ui'

export function AnalyticsPage() {
  const [days, setDays] = useState('7')
  const { version, refresh } = useInsightRefresh('usage')
  return <InsightPage title="Analytics" refresh={refresh} controls={<Select aria-label="Analytics period" value={days} onChange={e => setDays(e.target.value)}>
    <option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option>
    <option value="90">Last 90 days</option><option value="365">Last 365 days</option>
  </Select>}>
    <AnalyticsQuery key={days} days={Number(days)} version={version} />
  </InsightPage>
}

function AnalyticsQuery({ days, version }: { days: number; version: number }) {
  const data = useAsync(() => invoke('usage:summary', { days }), [days, version])
  return <QueryResult query={data}>{summary => <UsageDetails summary={summary} />}</QueryResult>
}

export function UsageDetails({ summary }: { summary: UsageSummary }) {
  const bots = useData(s => s.botMap)
  const providers = useData(s => s.providers)
  const [bot, setBot] = useState('')
  const [breakdown, setBreakdown] = useState<Breakdown>('model')
  const [metric, setMetric] = useState<Metric>('turns')
  const [limit, setLimit] = useState(20)
  const report = useMemo(() => analyzeUsage(summary, bot, breakdown), [summary, bot, breakdown])
  const buckets = useMemo(() => chartBuckets(report.daily, metric), [report, metric])
  const botLabel = (id: string) => bots.get(id)?.name ?? `Removed bot (${id.slice(0, 8) || 'unknown'})`
  const botIds = [...new Set([...summary.rows.map(row => row.botId), ...(bot ? [bot] : [])])].sort((a, b) => botLabel(a).localeCompare(botLabel(b)))
  const { total } = report
  const tokens = metricValue(total, 'tokens')
  function dimensionLabel(key: string) {
    if (breakdown === 'bot') return botLabel(key)
    if (breakdown === 'day') return dayName(key)
    const [provider, model] = JSON.parse(key) as [string, string]
    const route = providers.find(p => p.id === provider)
    return [model || 'Unspecified model', route?.label || provider || 'Unknown provider'].join(' · ')
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <Field label="Bot" className="w-56"><Select value={bot} onChange={e => { setBot(e.target.value); setLimit(20) }}>
        <option value="">All bots</option>{botIds.map(id => <option key={id} value={id}>{botLabel(id)}</option>)}
      </Select></Field>
      <p className="text-[12px] text-fg-2">{new Date(summary.from).toLocaleDateString()} – {new Date(summary.to - 1).toLocaleDateString()}</p>
    </div>
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line @2xl:grid-cols-4">
      {([['Model turns', total.turns], ['Automatic turns', total.automatic], ['Reported tokens', tokens], ['Turn errors', total.errors]] as const)
        .map(([label, value]) => <div key={label} className="bg-elevated px-4 py-4">
          <dt className="text-[12px] font-medium text-fg-2">{label}</dt>
          <dd className="mt-2 break-all text-[24px] font-semibold leading-tight tracking-tight tabular-nums">{value === null ? 'Unknown' : value.toLocaleString()}</dd>
        </div>)}
    </dl>
    {total.unreported > 0 && <p className="text-[12px] text-warn-fg">Token usage was unavailable for {total.unreported.toLocaleString()} of {total.turns.toLocaleString()} turns.</p>}
    {total.partial > 0 && <p className="text-[12px] text-warn-fg">Providers supplied only part of the token count for {total.partial.toLocaleString()} turns. Reported totals include the known portion.</p>}
    {total.legacy > 0 && <p className="text-[12px] text-warn-fg">Historical Codex records include {total.legacy.toLocaleString()} turns whose counts may include earlier turns.</p>}
    {total.turns === 0 ? <div className={panel}><h2 className="font-medium">No model activity in this period</h2><p className="mt-1 text-[13px] text-fg-2">Usage appears after a bot reaches a model. Choose another period or bot to see earlier work.</p></div> : <>
      <section className={panel}><div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold">Activity over time</h2>
        <Select aria-label="Chart metric" value={metric} onChange={e => setMetric(e.target.value as Metric)}>
          {Object.entries(metricName).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </Select>
      </div><DailyPlot buckets={buckets} metric={metric} /></section>
      <section className={panel}><div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold">Usage breakdown</h2><Segmented label="Group usage by" value={breakdown} size="sm"
          onChange={value => { setBreakdown(value); setLimit(20) }} options={[{ value: 'model', label: 'Model' }, { value: 'bot', label: 'Bot' }, { value: 'day', label: 'Day' }]} />
      </div>
        <div className="overflow-x-auto"><table className="w-full text-right text-[12px] tabular-nums">
          <thead><tr className="border-b border-line text-fg-2">{[breakdown === 'bot' ? 'Bot' : breakdown === 'day' ? 'Day' : 'Model / provider', 'Turns', 'Automatic', 'Input tokens', 'Output tokens', 'Errors']
            .map(label => <th scope="col" key={label} className="whitespace-nowrap px-2 py-2 font-medium first:pl-0 first:text-left">{label}</th>)}</tr></thead>
          <tbody>{report.groups.slice(0, limit).map(([key, group]) => {
            const unknown = metricValue(group, 'tokens') === null
            const count = (value: number) => unknown ? 'Unknown' : value.toLocaleString() + (group.unreported || group.partial ? ' (partial)' : '')
            return <tr className="border-b border-line-soft last:border-0" key={key}>
              <th scope="row" className="min-w-28 max-w-64 break-words py-2.5 pr-2 text-left font-medium">{dimensionLabel(key)}</th>
              {[group.turns.toLocaleString(), group.automatic.toLocaleString(), count(group.input), count(group.output), group.errors.toLocaleString()]
                .map((value, index) => <td key={index} className="whitespace-nowrap px-2">{value}</td>)}</tr>
          })}</tbody>
        </table></div>
        {limit < report.groups.length && <Button size="sm" className="mt-3" onClick={() => setLimit(n => n + 20)}>Show more rows</Button>}
      </section>
    </>}
    <p className="text-[12px] text-fg-2">Usage comes from model turns recorded on this device. Providers report tokens when available. Currency charges are unavailable in the turn log.</p>
  </div>
}
