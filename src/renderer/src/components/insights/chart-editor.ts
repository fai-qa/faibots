import { authoredContent } from '@shared/dashboard-validation'
import type { ChartCard, ChartStyle } from './chart-model'
import { cardSeries } from './chart-model'

export interface ChartDraft {
  style: ChartStyle
  names: string[]
  rows: { label: string; cells: string[] }[]
}

export function draftChart(chart?: ChartCard): ChartDraft {
  if (!chart) return { style: 'bar', names: ['Value'], rows: [{ label: '', cells: [''] }] }
  const series = cardSeries(chart)
  return { style: chart.chartType ?? 'bar', names: series.map(s => s.name),
    rows: chart.points.map((p,i) => ({ label: p.label, cells: series.map(s => s.values[i] == null ? '' : String(s.values[i])) })) }
}

/** Keep the import receipt through presentation changes, never after replacing the data. */
export function sameChartData(source: ChartCard, draft: ChartDraft): boolean {
  const original = draftChart(source)
  return original.names.length === draft.names.length && original.rows.length === draft.rows.length &&
    original.names.every((name, i) => name === draft.names[i]!.trim()) &&
    original.rows.every(({ label, cells }, i) => {
      const row = draft.rows[i]!
      return row.label.trim() === label && cells.every((value, col) => {
        const input = row.cells[col]?.trim()
        return value === (input ? String(Number(input)) : '')
      })
    })
}

export function readChart(draft: ChartDraft, unit: string): ChartCard {
  const values = draft.names.map((_name,col) => draft.rows.map((row,i) => {
    const cell = (row.cells[col] ?? '').trim()
    if (!cell) return null
    const n = Number(cell)
    if (!Number.isFinite(n)) throw new Error(`Enter a number for ${row.label || 'row '+(i + 1)}, ${draft.names[col] || 'series '+(col+1)}.`)
    return n
  }))
  if (draft.rows.some(row => !row.label.trim())) throw new Error('Name every chart category.')
  if (draft.names.some(name => !name.trim())) throw new Error('Name each data series.')
  if (!values.some(column => column.some(n => n !== null))) throw new Error('Add at least one numeric value.')
  const chart: ChartCard = { kind: 'chart', chartType: draft.style, unit: unit.trim() || undefined,
    seriesName: draft.names[0]!.trim(), points: draft.rows.map((row,i) => ({ label: row.label.trim(), value: values[0]![i]! })),
    ...(draft.names.length > 1 && { series: draft.names.slice(1).map((name,col) => ({ name: name.trim(), values: values[col+1]! })) }) }
  const parsed = authoredContent.safeParse(chart)
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'Check the chart data.')
  return chart
}

export const comparisonExample: ChartCard = {
  kind: 'chart', chartType: 'bar', unit: 'deliveries', seriesName: 'Planned',
  points: [40,48,52,60].map((value,i) => ({ label: 'Week '+(i+1), value })),
  series: [{ name: 'Delivered', values: [38,46,54,58] }]
}

export type StarterKind = 'comparison' | 'trend' | 'number'
export function starterFields(kind: StarterKind) {
  if (kind === 'comparison') return { title: 'Northstar weekly deliveries', content: comparisonExample }
  if (kind === 'trend') return { title: 'Weekly deliveries', content: { kind: 'chart' as const, chartType: 'area' as const,
    unit: 'deliveries', seriesName: 'Delivered', points: [38,46,54,58].map((value,i) => ({label:'Week '+(i+1), value})) } }
  return { title: 'Delivery target attainment', content: { kind: 'number' as const, value: 98, unit: '%', comparison: {label:'Target',value:100} } }
}
