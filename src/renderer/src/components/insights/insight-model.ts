import type { UsageRow, UsageSummary } from '@shared/domain'

export interface UsageTotals {
  turns: number
  automatic: number
  errors: number
  input: number
  output: number
  unreported: number
  partial: number
  legacy: number
  costTicks?: number
  costTurns?: number
  partialCost?: number
}

function emptyTotals(): UsageTotals {
  return { turns: 0, automatic: 0, errors: 0, input: 0, output: 0, unreported: 0, partial: 0, legacy: 0 }
}

function accumulate(total: UsageTotals, row: UsageRow): void {
  total.turns += row.turns
  total.automatic += row.automaticTurns
  total.errors += row.errors
  total.input += row.inputTokens
  total.output += row.outputTokens
  total.unreported += row.unreportedTurns ?? 0
  total.partial += row.partialTurns ?? 0
  total.legacy += row.legacyCodexTurns ?? 0
  if (row.reportedCostUsdTicks !== undefined) {
    total.costTicks = (total.costTicks ?? 0) + row.reportedCostUsdTicks
    total.costTurns = (total.costTurns ?? 0) + (row.costReportedTurns ?? 0)
    total.partialCost = (total.partialCost ?? 0) + (row.partialCostTurns ?? 0)
  }
}

export type Breakdown = 'model' | 'bot' | 'day'
export type Metric = 'turns' | 'tokens' | 'errors' | 'cost'
export function metricValue(total: UsageTotals, metric: Metric): number | null {
  if (metric === 'cost') return total.costTicks === undefined ? (total.turns ? null : 0) : total.costTicks / 10_000_000_000
  if (metric !== 'tokens') return total[metric]
  return total.turns > 0 && total.unreported === total.turns ? null : total.input + total.output
}

function localDay(date: Date): string {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}

export function analyzeUsage(summary: UsageSummary, botId: string, dimension: Breakdown) {
  const total = emptyTotals()
  const groups = new Map<string, UsageTotals>()
  const daily = new Map<string, UsageTotals>()
  // Advance by calendar date so reports spanning a clock change keep each local day once.
  const date = new Date(summary.from)
  date.setHours(0, 0, 0, 0)
  while (date.getTime() < summary.to) {
    daily.set(localDay(date), emptyTotals())
    date.setDate(date.getDate() + 1)
  }
  for (const row of summary.rows) {
    if (botId && row.botId !== botId) continue
    accumulate(total, row)
    const day = daily.get(row.day)
    if (day) accumulate(day, row)
    const key = dimension === 'bot' ? row.botId : dimension === 'day' ? row.day : JSON.stringify([row.providerId, row.modelId])
    const group = groups.get(key) ?? emptyTotals()
    accumulate(group, row)
    groups.set(key, group)
  }
  const entries = [...groups].sort(([keyA, a], [keyB, b]) =>
    dimension === 'day' ? keyB.localeCompare(keyA) : b.turns - a.turns || keyA.localeCompare(keyB))
  return { total, daily: [...daily], groups: entries }
}

export function dayName(key: string, includeYear = true): string {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year!, month! - 1, day!).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(includeYear && { year: 'numeric' }) })
}

export function chartBuckets(daily: [string, UsageTotals][], metric: Metric) {
  const span = daily.length > 100 ? 14 : daily.length > 35 ? 7 : 1
  const buckets: { first: string; last: string; value: number | null; input: number | null; output: number | null; missing: number }[] = []
  for (let i = 0; i < daily.length; i += span) {
    const items = daily.slice(i, i + span)
    const total = emptyTotals()
    for (const [, day] of items) {
      total.turns += day.turns
      total.errors += day.errors
      total.input += day.input
      total.output += day.output
      total.unreported += day.unreported
      total.partial += day.partial
      if (day.costTicks !== undefined) {
        total.costTicks = (total.costTicks ?? 0) + day.costTicks
        total.costTurns = (total.costTurns ?? 0) + (day.costTurns ?? 0)
        total.partialCost = (total.partialCost ?? 0) + (day.partialCost ?? 0)
      }
    }
    const unavailable = metricValue(total, 'tokens') === null
    buckets.push({ first: items[0]![0], last: items[items.length-1]![0], value: metricValue(total, metric),
      input: unavailable ? null : total.input, output: unavailable ? null : total.output, missing: total.unreported + total.partial })
  }
  return buckets
}
