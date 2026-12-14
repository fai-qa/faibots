import { z } from 'zod'

const chartNumber = z.number().finite().nullable()
const seriesName = z.string().trim().min(1).max(64)
const unit = z.string().trim().max(32).optional()

export const authoredContent = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('note'), text: z.string().trim().min(1).max(4000) }),
  z.object({ kind: z.literal('number'), value: z.number().finite(), unit,
    comparison: z.object({ label: z.string().trim().min(1).max(64), value: z.number().finite() }).optional() }),
  z.object({
    kind: z.literal('chart'), chartType: z.enum(['bar', 'line', 'area', 'donut']).optional(), unit,
    importInfo: z.object({
      source: z.string().trim().min(1).max(120), inputRows: z.number().int().nonnegative(), matchedRows: z.number().int().nonnegative(),
      observations: z.array(z.number().int().positive().max(10_000)).min(1).max(4).optional(),
      category: z.string().trim().min(1).max(80), aggregation: z.string().trim().min(1).max(80), filter: z.string().max(160).optional()
    }).refine(info => info.matchedRows <= info.inputRows, 'Matched rows cannot exceed the input.').optional(),
    seriesName: seriesName.optional(),
    points: z.array(z.object({ label: z.string().trim().min(1).max(80), value: chartNumber })).min(1).max(40),
    series: z.array(z.object({ name: seriesName, values: z.array(chartNumber).min(1).max(40) })).max(3).optional()
      .describe('Additional named series. Give one value per point label, in the same order. Use null for an unavailable value.')
  }).superRefine((chart, ctx) => {
    const series = chart.series ?? []
    const info = chart.importInfo
    if (info?.observations) {
      const values = [chart.points.map(p => p.value), ...series.map(s => s.values)]
      if (info.observations.length !== values.length || values.some((list, i) => {
        const present = list.filter(n => n !== null).length
        const count = info.observations![i]!
        return !present || count < present || count > info.matchedRows - (list.length - present)
      })) ctx.addIssue({ code: 'custom', message: 'Check how many rows supplied a number for each series.' })
    }
    if (series.some(s => s.values.length !== chart.points.length)) ctx.addIssue({ code: 'custom', message: 'Every series must have one value per chart label.' })
    const names = [chart.seriesName ?? 'Value', ...series.map(s => s.name)].map(s => s.toLowerCase())
    if (new Set(names).size !== names.length) ctx.addIssue({ code: 'custom', message: 'Choose a distinct name for each series.' })
    if (chart.chartType === 'donut' && (series.length || chart.points.length > 8 ||
      chart.points.some(p => p.value === null || p.value < 0) || !chart.points.some(p => p.value !== null && p.value > 0))) {
      ctx.addIssue({ code: 'custom', message: 'Use one complete series with 1–8 nonnegative values and a positive total for a composition chart.' })
    }
  })
])
export const dashboardContent = z.union([
  z.object({ kind: z.literal('live'), feed: z.enum(['attention', 'schedule', 'usage', 'activity', 'team', 'tasks']) }),
  authoredContent
])
export const cardFields = z.object({ title: z.string().trim().min(1).max(100), content: dashboardContent })
export const layoutAction = z.enum(['earlier', 'later', 'wider', 'narrower', 'remove'])
