import type { DashboardContent } from '@shared/dashboard'

export const CSV_BYTES = 1024 * 1024
const MAX_ROWS = 10_000
const MAX_COLUMNS = 64
export const MAX_FILTERS = 4
export const MAX_VALUES = 4

export interface CsvTable {
  headers: string[]
  rows: { line: number; cells: string[] }[]
}

// A spreadsheet header may contain commas. Only an unquoted tab selects TSV.
export function tableDelimiter(source: string) {
  let quoted = false
  const start = source.match(/^\uFEFF?[\r\n]*/)![0].length
  for (let i = start; i < source.length; i++) {
    const c = source[i]
    if (c === '"') quoted = !quoted // A doubled quote leaves the state unchanged.
    else if (!quoted && c === '\t') return '\t'
    else if (!quoted && (c === '\r' || c === '\n')) break
  }
  return ','
}

export function parseCsv(source: string, delimiter: ',' | '\t' = ','): CsvTable {
  if (source.length > CSV_BYTES || new TextEncoder().encode(source).length > CSV_BYTES)
    throw new Error('Choose a CSV of 1 MiB or less.')
  const csv = source.replace(/^\uFEFF/, '')
  let headers: string[] = []
  const rows: CsvTable['rows'] = []
  let cells: string[] = [], field = '', line = 1, start = 1
  let quoted = false, closed = false, started = false
  function finishField() {
    cells.push(field)
    if (cells.length > MAX_COLUMNS) throw new Error('Use at most 64 columns.')
    field = ''
    closed = false
  }
  function finishRow() {
    if (started) {
      finishField()
      if (!headers.length) {
        headers = cells.map(name => name.trim())
        if (headers.length < 2) throw new Error('Use a comma-separated header with a category and a value column.')
        if (headers.some(name => !name || name.length > 128)) throw new Error('Name each column in the header using 1–128 characters.')
        if (new Set(headers.map(name => name.toLowerCase())).size !== headers.length) throw new Error('Give each column a distinct header.')
      } else {
        if (cells.length !== headers.length) throw new Error('Line ' + start + ' has ' + cells.length + ' fields. Expected ' + headers.length + '. Quote values that contain commas.')
        if (rows.length >= MAX_ROWS) throw new Error('Use at most 10,000 data rows per import.')
        rows.push({ line: start, cells })
      }
    }
    cells = []
    field = ''
    closed = false
    started = false
  }
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]
    if (c === '\r' || c === '\n') {
      const crlf = c === '\r' && csv[i + 1] === '\n'
      if (quoted) field += crlf ? '\r\n' : c
      else finishRow()
      if (crlf) i++
      line++
      if (!quoted) start = line
      continue
    }
    started = true
    if (quoted) {
      if (c !== '"') field += c
      else if (csv[i + 1] === '"') { field += '"'; i++ }
      else { quoted = false; closed = true }
    } else if (c === delimiter) finishField()
    else if (closed) throw new Error('Line ' + line + ' has text after a closing quote. Follow the quote with a comma or a line break.')
    else if (c === '"') {
      if (field.length) throw new Error('Line ' + line + ' has a quote inside an unquoted field. Quote the whole field and double any inner quotes.')
      quoted = true
    } else field += c
  }
  if (quoted) throw new Error('Close the quoted field starting in the record on line ' + start + '.')
  finishRow()
  if (!rows.length) throw new Error('Include a header and at least one data row.')
  return { headers, rows }
}

export const aggregationLabels = { sum: 'Sum', mean: 'Average', min: 'Minimum', max: 'Maximum' } as const
export type Aggregation = keyof typeof aggregationLabels
export const filterLabels = { equal: 'equals', different: 'does not equal', contains: 'contains', present: 'is not blank', empty: 'is blank', atLeast: 'is at least', atMost: 'is at most' } as const
export interface ImportFilter { column: number; operation: keyof typeof filterLabels; value: string }
export type DecimalMark = 'point' | 'comma'
export interface ImportMapping { category: number; values: number[]; aggregation: Aggregation; filters: ImportFilter[]; decimalMark?: DecimalMark }
type Chart = Extract<DashboardContent, { kind: 'chart' }>

export function importProvenance(table: CsvTable, mapping: ImportMapping, result: Pick<ReturnType<typeof transformCsv>, 'matched' | 'observations'>, filename: string, includeFilterValues = true) {
  const compact = (s: string) => s.replace(/\s+/g, ' ').trim()
  const clipped = (s: string, limit: number) => s.length > limit ? s.slice(0, limit - 1) + '…' : s
  const conditions = mapping.filters.map(f => {
    const condition = filterLabels[f.operation]
    return compact(table.headers[f.column]!) + ' ' + condition + (f.operation === 'empty' || f.operation === 'present' ? '' : ' “' + compact(f.value) + '”')
  })
  const filter = includeFilterValues ? conditions.join(' AND ') :
    conditions.length ? conditions.length + (conditions.length === 1 ? ' filter applied' : ' filters applied') : ''
  return {
    source: clipped(compact(filename.split(/[\\/]/).at(-1) || '') || 'Pasted CSV', 120),
    inputRows: table.rows.length, matchedRows: result.matched, observations: result.observations,
    category: clipped(compact(table.headers[mapping.category]!), 80), aggregation: aggregationLabels[mapping.aggregation],
    ...(filter ? { filter: clipped(filter, 160) } : {})
  }
}

// Keep decimal sums in base 10 until the final dashboard number is produced.
interface Decimal { coefficient: bigint; exponent: number }
function parts(raw: string): Decimal {
  const [mantissa = '', exponent = '0'] = raw.toLowerCase().split('e')
  const dot = mantissa.indexOf('.')
  const digits = mantissa.replace('.', '')
  const withoutTrailing = digits.replace(/0+$/, '')
  if (!withoutTrailing || /^[+-]?$/.test(withoutTrailing)) return { coefficient: 0n, exponent: 0 }
  return {
    coefficient: BigInt(withoutTrailing),
    exponent: Number(exponent) - (dot < 0 ? 0 : mantissa.length - 1 - dot) + digits.length - withoutTrailing.length
  }
}

function fits(value: number, decimal: Decimal) {
  const stored = parts(String(value))
  return decimal.coefficient === stored.coefficient && decimal.exponent === stored.exponent
}

function numeric(raw: string, mark: DecimalMark = 'point'): { value: number; decimal: Decimal } | null {
  let cell = raw.trim()
  if (!cell) return null
  // Arabic and Persian digits and their separators have unambiguous meanings.
  if (/[٠-٩۰-۹٫٬]/.test(cell)) {
    cell = cell.replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x6f0))
    if (/[٫٬]/.test(cell)) {
      if (/[.,]/.test(cell)) throw new Error('Use a single decimal and grouping convention in this value.')
      cell = cell.replaceAll('٫', '.').replaceAll('٬', ',')
      mark = 'point'
    }
  }
  if (mark === 'comma') cell = cell.replace(/[.,]/g, c => c === ',' ? '.' : ',')
  if (cell.length > 128 || !/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(cell))
    throw new Error('Check the number format, leave the value blank, or filter out this row.')
  const clean = cell.replaceAll(',', '')
  const value = Number(clean)
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) throw new Error('Use a finite number within the safe integer range.')
  const decimal = parts(clean)
  if (!fits(value, decimal))
    throw new Error('This value exceeds the precision of a dashboard number. Round the source value explicitly.')
  return { value, decimal }
}

export function initialMapping(table: CsvTable, decimalMark: DecimalMark = 'point'): ImportMapping {
  const sample = table.rows.slice(0, 30)
  const numericColumns = table.headers.map((_, i) => {
    try { return sample.some(row => row.cells[i]!.trim()) && sample.every(row => { numeric(row.cells[i]!, decimalMark); return true }) }
    catch { return false }
  })
  const firstText = numericColumns.indexOf(false)
  const category = firstText < 0 ? 0 : firstText
  const values = table.headers.map((_, i) => i).filter(i => i !== category && numericColumns[i]).slice(0, MAX_VALUES)
  return { category, values, aggregation: 'sum', filters: [], decimalMark }
}

interface Measure { count: number; sum: Decimal; min: number; max: number }
const measures = (n: number): Measure[] => Array.from({ length: n }, () => ({ count: 0, sum: { coefficient: 0n, exponent: 0 }, min: Infinity, max: -Infinity }))

function include(m: Measure, value: number, decimal: Decimal, agg: Aggregation) {
  m.count++
  m.min = Math.min(m.min, value)
  m.max = Math.max(m.max, value)
  if (agg === 'min' || agg === 'max' || !decimal.coefficient) return
  const a = m.sum, b = decimal
  // Cancelling entries still establish precision for a later repeating mean.
  if (!a.coefficient && b.exponent <= a.exponent) { m.sum = b; return }
  const exponent = Math.min(a.exponent, b.exponent)
  m.sum = { coefficient: a.coefficient * 10n ** BigInt(a.exponent - exponent) + b.coefficient * 10n ** BigInt(b.exponent - exponent), exponent }
}

/** Round the rational value in units of the finest input digit, e.g. cents. */
function roundedUnits(decimal: Decimal, count: bigint, unitExponent: number) {
  const places = decimal.exponent - unitExponent
  const numerator = decimal.coefficient * 10n ** BigInt(Math.max(0, places))
  const denominator = count * 10n ** BigInt(Math.max(0, -places))
  return (numerator + (numerator < 0n ? -1n : 1n) * (denominator / 2n)) / denominator
}

function result(m: Measure, agg: Aggregation): number | null {
  if (!m.count) return null
  if (agg === 'min') return m.min
  if (agg === 'max') return m.max
  let { coefficient, exponent } = m.sum
  let exact = true
  if (agg === 'mean') {
    // Preserve terminating means. Repeating decimals necessarily round for display.
    const numerator = coefficient * 10n ** 34n
    exact = numerator % BigInt(m.count) === 0n
    coefficient = numerator / BigInt(m.count)
    exponent -= 34
  }
  const raw = String(coefficient) + 'e' + String(exponent)
  const n = Number(raw)
  const scale = Math.min(m.sum.exponent, 0)
  if (!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n)) ||
    (n === 0 && coefficient !== 0n) || (exact ? !fits(n, parts(raw)) :
      roundedUnits(m.sum, BigInt(m.count), scale) !== roundedUnits(parts(String(n)), 1n, scale)))
    throw new Error('The aggregate exceeds dashboard precision and would lose digits. Narrow the filters or round the source values explicitly.')
  return n
}

export function transformCsv(table: CsvTable, mapping: ImportMapping) {
  const { category, values, aggregation, filters, decimalMark = 'point' } = mapping
  const valid = (n: number) => Number.isInteger(n) && n >= 0 && n < table.headers.length
  if (!valid(category)) throw new Error('Choose a category column.')
  if (!values.length || values.length > MAX_VALUES || values.includes(category) || values.some(v => !valid(v)) || new Set(values).size !== values.length)
    throw new Error('Choose one to four distinct value columns in addition to the category.')
  if (values.some(i => table.headers[i]!.length > 64)) throw new Error('Shorten each selected value column header to 64 characters or fewer.')
  if (filters.length > MAX_FILTERS) throw new Error('Use up to four filters.')
  const conditions: ((cells: string[]) => boolean)[] = []
  const numberConditions: { column: number; lower: boolean; limit: number }[] = []
  filters.forEach((f, i) => {
    if (!valid(f.column)) throw new Error('Choose a column for filter ' + (i + 1) + '.')
    const needle = f.value.trim().toLowerCase()
    if (f.operation !== 'empty' && f.operation !== 'present' && !needle) throw new Error('Enter a value for filter ' + (i + 1) + '.')
    if (f.operation === 'atLeast' || f.operation === 'atMost') {
      let limit: ReturnType<typeof numeric>
      try { limit = numeric(needle, decimalMark) }
      catch { throw new Error('Enter a valid numeric threshold for filter ' + (i + 1) + '.') }
      if (limit) numberConditions.push({ column: f.column, lower: f.operation === 'atLeast', limit: limit.value })
      return
    }
    const operation = f.operation
    conditions.push((cells: string[]) => {
      const actual = cells[f.column]!.trim().toLowerCase()
      switch (operation) {
        case 'equal': return actual === needle
        case 'different': return actual !== needle
        case 'contains': return actual.includes(needle)
        case 'present': return !!actual
        case 'empty': return !actual
      }
    })
  })
  let matched = 0, missing = 0
  const groups = new Map<string, Measure[]>()
  const all = measures(values.length)
  for (const row of table.rows) {
    if (!conditions.every(test => test(row.cells))) continue
    let withinRange = true
    for (const condition of numberConditions) {
      let number: ReturnType<typeof numeric>
      try { number = numeric(row.cells[condition.column]!, decimalMark) }
      catch (err) { throw new Error('Line ' + row.line + ', filter column “' + table.headers[condition.column] + '”. ' + (err as Error).message) }
      if (!number || (condition.lower ? number.value < condition.limit : number.value > condition.limit)) withinRange = false
    }
    if (!withinRange) continue
    matched++
    const label = row.cells[category]!.trim()
    if (!label) throw new Error('Line ' + row.line + ' has a blank category. Name it or apply an “is not blank” filter.')
    if (label.length > 80) throw new Error('Shorten the category on line ' + row.line + ' to 80 characters or fewer.')
    let group = groups.get(label)
    if (!group) {
      if (groups.size === 40) throw new Error('The chart supports 40 categories. Add a filter or choose a different category column.')
      group = measures(values.length)
      groups.set(label, group)
    }
    for (const [index, column] of values.entries()) {
      let n: ReturnType<typeof numeric>
      try { n = numeric(row.cells[column]!, decimalMark) }
      catch (err) { throw new Error('Line ' + row.line + ', column “' + table.headers[column] + '”. ' + (err as Error).message) }
      if (!n) { missing++; continue }
      include(group[index]!, n.value, n.decimal, aggregation)
      include(all[index]!, n.value, n.decimal, aggregation)
    }
  }
  if (!matched) throw new Error('No rows match these filters. Change or remove a filter.')
  const absent = all.findIndex(m => !m.count)
  if (absent >= 0) throw new Error('Column “' + table.headers[values[absent]!] + '” has no numeric values in the filtered rows. Deselect it or adjust the filters.')
  const grouped = Array.from(groups, ([label, list]) => ({ label, values: list.map(m => result(m, aggregation)) }))
  const names = values.map(i => table.headers[i]!)
  const chart: Chart = {
    kind: 'chart', chartType: 'bar', seriesName: names[0],
    points: grouped.map(row => ({ label: row.label, value: row.values[0] ?? null })),
    series: names.slice(1).map((name, i) => ({ name, values: grouped.map(row => row.values[i + 1] ?? null) }))
  }
  return { grouped, names, chart, matched, missing, observations: all.map(m => m.count), totals: all.map(m => result(m, aggregation)) }
}
