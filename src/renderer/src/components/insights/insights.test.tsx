import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { UsageRow, UsageSummary } from '@shared/domain'
import { UsageDetails } from './AnalyticsPage'
import { SavedContent } from './WorkspaceInsights'
import { analyzeUsage, chartBuckets, metricValue } from './insight-model'

const base: UsageRow = {
  day: '2026-12-08', botId: 'one', providerId: 'provider-a', modelId: 'm',
  turns: 2, automaticTurns: 1, inputTokens: 20, outputTokens: 5, errors: 1
}
const history: UsageSummary = { from: new Date(2026, 11, 8).getTime(), to: new Date(2026, 11, 11).getTime(), rows: [
  base, { ...base, botId: 'two', providerId: 'provider-b', turns: 1, automaticTurns: 0, errors: 0, unreportedTurns: 1, inputTokens: 0, outputTokens: 0 },
  { ...base, day: '2026-12-10', turns: 3, legacyCodexTurns: 1, unreportedTurns: 1 }
] }
describe('workspace analytics', () => {
  it('gives removed bots distinct, stable labels without showing historical IDs in option text', () => {
    const ids = ['same-prefix-desk', 'same-prefix-team']
    const labelsFor = (values: string[]) => {
      const summary = { ...history, rows: values.map(botId => ({ ...base, botId })) }
      const html = renderToStaticMarkup(<UsageDetails summary={summary} />)
      return values.map(id => html.match(new RegExp('<option value="' + id + '">([^<]*)</option>'))?.[1])
    }
    const labels = labelsFor(ids)
    expect(labels).toEqual([expect.stringMatching(/^Removed bot · [A-Z0-9]+$/), expect.stringMatching(/^Removed bot · [A-Z0-9]+$/)])
    expect(labels[0]).not.toEqual(labels[1])
    expect(labelsFor([ids[1]!])).toEqual([labels[1]])
    expect(labelsFor([...ids].reverse())).toEqual([...labels].reverse())
  })
  it('aggregates totals without merging models on different providers', () => {
    const r = analyzeUsage(history, '', 'model')
    expect(r.total).toEqual({ turns: 6, automatic: 2, errors: 2, input: 40, output: 10, unreported: 2, partial: 0, legacy: 1 })
    expect(r.groups.map(([id]) => JSON.parse(id))).toEqual([['provider-a', 'm'], ['provider-b', 'm']])
    expect(r.daily.map(([day, t]) => [day, t.turns])).toEqual([['2026-12-08', 3], ['2026-12-09', 0], ['2026-12-10', 3]])
    expect(analyzeUsage(history, 'one', 'bot').groups).toHaveLength(1)
    expect(analyzeUsage(history, '', 'day').groups[0]![0]).toBe('2026-12-10')
  })
  it('distinguishes zero, unavailable usage and partial provider counts', () => {
    const report = analyzeUsage(history, 'two', 'bot')
    expect(metricValue(report.total, 'tokens')).toBeNull()
    expect(chartBuckets(report.daily, 'tokens').map(b => b.value)).toEqual([null, 0, 0])
    expect(chartBuckets(analyzeUsage(history, '', 'day').daily, 'tokens')[0]).toMatchObject({ value: 25, missing: 1 })
    const html = renderToStaticMarkup(<UsageDetails summary={history} />)
    expect(html).toContain('Usage breakdown')
    expect(html).toContain('Token usage was unavailable for 2 of 6 turns')
    expect(html).toContain('Historical Codex records')
    expect(html).toContain('Unknown')
  })
  it('groups long time ranges including sparse and negative-offset calendar dates', () => {
    const start = new Date(2026, 8, 1), end = new Date(2026, 10, 1)
    const r = analyzeUsage({ from: start.getTime(), to: end.getTime(), rows: [] }, '', 'day')
    expect(r.daily).toHaveLength(61)
    const plot = chartBuckets(r.daily,'turns')
    expect(plot).toHaveLength(9)
    expect(plot.at(-1)).toMatchObject({ first: '2026-10-27', last: '2026-10-31', value: 0 })
    expect(renderToStaticMarkup(<UsageDetails summary={{ ...history, rows: [] }} />)).toContain('No model activity in this period')
  })
  it('shows reported dollar subtotals with explicit gaps, including genuinely free calls', () => {
    const summary = { ...history, rows: [
      { ...base, day: '2026-12-08', reportedCostUsdTicks: 37_756_000, costReportedTurns: 1 },
      { ...base, day: '2026-12-09' },
      { ...base, day: '2026-12-10', reportedCostUsdTicks: 0, costReportedTurns: 2 }
    ] }
    const report = analyzeUsage(summary, '', 'model')
    expect(chartBuckets(report.daily, 'cost').map(bucket => bucket.value)).toEqual([0.0037756, null, 0])
    expect(report.total.costTurns).toBe(3)
    const html = renderToStaticMarkup(<UsageDetails summary={summary} />)
    expect(html).toContain('0.0037756')
    expect(html).toContain('3 of 6 turns reported USD')
    expect(html).toContain('Reported cost is a subtotal')
    expect(renderToStaticMarkup(<UsageDetails summary={history} />)).toContain('No USD cost receipt')
  })
  it('renders saved text inert and shows the sign and unit of each chart value', () => {
    expect(renderToStaticMarkup(<SavedContent content={{ kind: 'note', text: '<script>unsafe()</script>' }} />)).toContain('&lt;script&gt;')
    const html = renderToStaticMarkup(<SavedContent content={{ kind: 'chart', unit: '%', points: [{ label: 'Mon', value: -7 }, { label: 'Tue', value: 9 }] }} />)
    expect(html).toContain('-7 %')
    expect(html).toContain('Value (%)')
    expect(html).toMatch(/Tue<\/th><td[^>]*>9<\/td>/)
    expect(html).toContain('Inspect chart values')
  })
})
