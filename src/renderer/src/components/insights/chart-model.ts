import type { DashboardContent } from '@shared/dashboard'

export type ChartCard = Extract<DashboardContent, { kind: 'chart' }>
export type ChartStyle = NonNullable<ChartCard['chartType']>
export interface PlotSeries { name: string; values: (number | null)[] }

export function cardSeries(chart: ChartCard): PlotSeries[] {
  return [{ name: chart.seriesName ?? 'Value', values: chart.points.map(row => row.value) }, ...chart.series ?? []]
}

/** A matching row can be missing one measure even if every category has a bar. */
export function coverageNote(chart: ChartCard): string {
  const info = chart.importInfo
  if (!info) return ''
  if (!info.observations) return 'This import did not record how many rows supplied each value.'
  const names = [chart.seriesName ?? 'Value', ...chart.series?.map(s => s.name) ?? []]
  const partial = info.observations.flatMap((count, i) => count < info.matchedRows
    ? [names[i] + ' available for ' + count + ' of ' + info.matchedRows + ' rows.'] : [])
  return partial.length ? partial.join(' ') + ' Blank cells were excluded.' : ''
}

/** Safe to bake into standalone images. No source labels, conditions or row counts. */
export function chartCaution(chart: ChartCard, sourceUnavailable = false) {
  return [sourceUnavailable && 'Refresh failed. Last saved values.',
    coverageNote(chart) && (chart.importInfo?.observations ? 'Blank cells were excluded.' : 'Value counts unavailable.')
  ].filter(Boolean).join(' ')
}

const exact = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 17 })
const compactLarge = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 })
const compactSmall = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 })

export function displayNumber(n: number, compact = false): string {
  const abs = Math.abs(n)
  if ((abs > 0 && abs < .00001) || abs >= 1e18) return compact ? n.toExponential(1) : n.toString()
  // Round-trip display of finite chart input rather than rounding fractions to zero.
  return (compact ? (abs >= 10000 ? compactLarge : compactSmall) : exact).format(n)
}

/** Scale in units of a power of ten before subtracting to keep very large mixed-sign data finite. */
export function chartScale(values: (number | null)[]) {
  const numbers = values.filter((v): v is number => v !== null)
  const maxAbs = Math.max(0, ...numbers.map(Math.abs)) || 1
  const factor = 10 ** Math.floor(Math.log10(maxAbs)) || maxAbs
  const lo = Math.min(0, ...numbers.map(n => n / factor)), hi = Math.max(0, ...numbers.map(n => n / factor))
  const rawStep = ((hi - lo) || 1) / 4
  const stepBase = 10 ** Math.floor(Math.log10(rawStep))
  const step = ([1, 2, 2.5, 5, 10].find(s => s * stepBase >= rawStep) ?? 10) * stepBase
  let low = Math.floor(lo / step) * step, high = Math.ceil(hi / step) * step
  if (low === high) high = low + 1
  if (!Number.isFinite(low * factor)) low = lo
  if (!Number.isFinite(high * factor)) high = hi
  const ticks: number[] = []
  for (let i = Math.ceil(low / step); i <= Math.floor(high / step); i++) {
    const tick = i * step * factor
    if (Number.isFinite(tick) && !ticks.includes(tick)) ticks.push(tick)
  }
  return { ticks, fraction: (n: number) => (n / factor - low) / (high - low) }
}

export function plottedSegments(values: (number | null)[], x: (i: number) => number, y: (n: number) => number) {
  const runs: { x: number; y: number }[][] = []
  let current: { x: number; y: number }[] = []
  values.forEach((value, index) => {
    if (value === null) { if (current.length) runs.push(current); current = []; return }
    current.push({ x: x(index), y: y(value) })
  })
  if (current.length) runs.push(current)
  return runs
}

export function inspectionIndex(key: string, current: number, count: number): number | null {
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (key === 'ArrowLeft' || key === 'ArrowDown') return Math.max(0, current - 1)
  if (key === 'ArrowRight' || key === 'ArrowUp') return Math.min(count - 1, current + 1)
  return null
}
