import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { z } from 'zod'
import type { DashboardCard, DashboardContent, LinkedCsvInvoke } from '@shared/dashboard'
import { cardFields } from '@shared/dashboard-validation'
import { importProvenance, parseCsv, transformCsv, type CsvTable, type ImportMapping } from '@shared/dashboard-csv'
import type { EventBus } from '../contracts'
import { num, str, transaction, type Db } from '../store/db'
import { addCard, getDashboardCard } from './dashboard'
import { readLocalCsv, selectedCsvPath } from './csv-file'

const column = z.number().int().min(0).max(63)
const mappingSchema = z.object({
  category: column, values: z.array(column).min(1).max(4), aggregation: z.enum(['sum', 'mean', 'min', 'max']),
  decimalMark: z.enum(['point', 'comma']).optional(),
  filters: z.array(z.object({ column, operation: z.enum(['equal', 'different', 'contains', 'present', 'empty', 'atLeast', 'atMost']),
    value: z.string().max(4096) }).strict()).max(4)
}).strict()
const recipeSchema = z.object({ headers: z.array(z.string()).min(2).max(64), mapping: mappingSchema, unit: z.string().trim().max(32).optional(),
  includeFilterValues: z.boolean() })
type Recipe = z.infer<typeof recipeSchema>
type Chart = Extract<DashboardContent, { kind: 'chart' }>
type Refresh = LinkedCsvInvoke['dashboard:refresh-linked']['res']
const newLink = recipeSchema.pick({ mapping: true, unit: true, includeFilterValues: true }).extend({ token: z.uuid(), title: z.string().trim().min(1).max(100) }).strict()
const refreshLink = z.object({ id: z.string().min(1).max(128), updatedAt: z.number().int().nonnegative() }).strict()
const previewLifetime = 30 * 60_000
const stale = (): Refresh => ({ status: 'stale', message: 'The chart changed or was removed. Reopen the dashboard and try again.' })

function mapHeaders(recipe: Recipe, table: CsvTable): ImportMapping {
  const locate = (oldIndex: number) => {
    const name = recipe.headers[oldIndex]
    const index = name === undefined ? -1 : table.headers.indexOf(name)
    if (index < 0) throw Error(name ? 'The linked CSV is missing the “' + name + '” column. Restore its header and refresh again.' : 'Choose a column in the preview.')
    return index
  }
  const { mapping } = recipe
  return { ...mapping, category: locate(mapping.category), values: mapping.values.map(locate),
    filters: mapping.filters.map(filter => ({ ...filter, column: locate(filter.column) })) }
}

function chartFromCsv(table: CsvTable, recipe: Recipe, filename: string, previous?: Chart): Chart {
  const mapping = mapHeaders(recipe, table)
  const data = transformCsv(table, mapping)
  const { chart } = data
  if (previous) {
    // Preserve published category order for returning labels. New labels follow in source order.
    const index = new Map(chart.points.map((point, i) => [point.label, i] as const))
    const order: number[] = []
    for (const point of previous.points) {
      const next = index.get(point.label)
      if (next !== undefined) { order.push(next); index.delete(point.label) }
    }
    order.push(...index.values())
    chart.points = order.map(i => chart.points[i]!)
    if (chart.series) chart.series = chart.series.map(series => ({ ...series, values: order.map(i => series.values[i]!) }))
  }
  return { ...chart, ...(recipe.unit && { unit: recipe.unit }), importInfo: importProvenance(table, mapping, data, filename, recipe.includeFilterValues) }
}

interface Preview { path: string; digest: string; expires: number; busy?: boolean; published?: { signature: string; id: string } }
type Handlers = { [K in keyof LinkedCsvInvoke]: (req: LinkedCsvInvoke[K]['req']) => Promise<LinkedCsvInvoke[K]['res']> }

export function linkedCsvHandlers(db: Db, bus: EventBus, choose: () => Promise<string | undefined>): Handlers {
  const previews = new Map<string, Preview>()
  const pending = new Map<string, { revision: number; work: Promise<Refresh> }>()
  const signal = () => bus.emit('dashboard:changed', {})
  const select = 'select s.*, c.title, c.content, c.updated_at from dashboard_csv_sources s join dashboard_cards c on c.id=s.card_id where s.card_id=?'

  async function refresh(id: string, revision: number): Promise<Refresh> {
    const source = db.prepare(select).get(id)
    if (!source || source.updated_at !== revision) return stale()
    let change: { digest: string; content: string } | undefined
    let issue: string | undefined
    try {
      const file = await readLocalCsv(str(source.path))
      const current = JSON.parse(str(source.content)) as Chart
      if (file.digest !== source.digest || !current.importInfo?.observations) {
        const recipe = recipeSchema.parse(JSON.parse(str(source.recipe)))
        const chart = chartFromCsv(parseCsv(file.text), recipe, str(source.filename), current)
        const fields = cardFields.parse({ title: str(source.title), content: chart })
        change = { digest: file.digest, content: JSON.stringify(fields.content) }
      }
    } catch (err) {
      issue = err instanceof Error ? err.message.slice(0, 500) : 'The linked CSV could not be refreshed.'
    }
    const result: Refresh = transaction(db, () => {
      const latest = db.prepare(select).get(id)
      if (!latest || latest.updated_at !== revision || latest.generation !== source.generation) return stale()
      const at = Math.max(Date.now(), num(latest.last_attempt_at))
      if (issue) {
        if (issue !== latest.error) db.prepare('update dashboard_csv_sources set error=?,last_attempt_at=?,generation=generation+1 where card_id=?').run(issue, at, id)
        return { status: 'failed', message: issue, card: getDashboardCard(db, id) }
      }
      if (change) db.prepare('update dashboard_cards set content=?,updated_at=max(updated_at+1,?) where id=?').run(change.content, at, id)
      db.prepare(`update dashboard_csv_sources set digest=?,last_successful_at=?,last_attempt_at=?,error=null,generation=generation+1 where card_id=?`)
        .run(change?.digest ?? str(latest.digest), at, at, id)
      return { status: change ? 'updated' : 'unchanged', card: getDashboardCard(db, id) }
    })
    if (result.status === 'updated' || (result.status !== 'stale' && (source.error ?? undefined) !== issue)) signal()
    return result
  }

  return {
    'dashboard:choose-csv': async () => {
      const chosen = await choose()
      if (!chosen) return null
      const path = await selectedCsvPath(chosen)
      const file = await readLocalCsv(path)
      parseCsv(file.text)
      for (const [key, preview] of previews) if (preview.expires <= Date.now()) previews.delete(key)
      while (previews.size >= 8) previews.delete(previews.keys().next().value!)
      const token = randomUUID()
      previews.set(token, { path, digest: file.digest, expires: Date.now() + previewLifetime })
      return { token, filename: basename(path), text: file.text }
    },
    'dashboard:add-linked': async req => {
      const { token, title, mapping, unit, includeFilterValues } = newLink.parse(req)
      const preview = previews.get(token)
      if (!preview || preview.expires <= Date.now()) throw Error('This CSV preview expired. Choose the file again.')
      const signature = JSON.stringify([title, mapping, unit, includeFilterValues])
      if (preview.published) {
        const card = getDashboardCard(db, preview.published.id)
        if (card && signature === preview.published.signature) return card
        throw Error('This preview has already been used. Choose the file again.')
      }
      if (preview.busy) throw Error('This CSV is already being added.')
      preview.busy = true
      try {
        const file = await readLocalCsv(preview.path)
        if (file.digest !== preview.digest) throw Error('The CSV changed after preview. Choose it again to review the latest data.')
        const table = parseCsv(file.text), filename = basename(preview.path)
        const recipe: Recipe = { headers: table.headers, mapping, unit, includeFilterValues }
        const fields = cardFields.parse({ title, content: chartFromCsv(table, recipe, filename) })
        const id = transaction(db, () => {
          const id = addCard(db, fields), at = Date.now()
          db.prepare(`insert into dashboard_csv_sources(card_id,path,filename,recipe,digest,last_successful_at,last_attempt_at)
            values (?,?,?,?,?,?,?)`).run(id, preview.path, filename, JSON.stringify(recipe), file.digest, at, at)
          return id
        })
        preview.published = { id, signature }
        signal()
        return getDashboardCard(db, id)!
      } finally { preview.busy = false }
    },
    'dashboard:refresh-linked': async req => {
      const { id, updatedAt } = refreshLink.parse(req)
      const existing = pending.get(id)
      if (existing?.revision === updatedAt) return existing.work
      const work = refresh(id, updatedAt)
      pending.set(id, { revision: updatedAt, work })
      try { return await work }
      finally { if (pending.get(id)?.work === work) pending.delete(id) }
    }
  }
}
