import { parseCsv, transformCsv } from '@shared/dashboard-csv'
import { draftChart, readChart } from './chart-editor'
import type { ChartStyle } from './chart-model'

export type VisualFormat = 'png' | 'svg' | 'docx' | 'pptx'

// A spreadsheet header may contain commas. Only an unquoted tab selects TSV.
function tableDelimiter(source: string) {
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

/** Keep the editor and the existing CSV importer on the same numeric and quoting rules. */
export function chartFromTable(source: string, style: ChartStyle) {
  const table = parseCsv(source, tableDelimiter(source))
  if (table.rows.length > 40) throw new Error('Paste up to 40 categories or use Import CSV to group or filter rows.')
  if (new Set(table.rows.map(row => row.cells[0]!.trim())).size !== table.rows.length)
    throw new Error('Use distinct category labels or use Import CSV to combine repeated categories.')
  const { chart } = transformCsv(table, {
    category: 0, values: table.headers.slice(1).map((_, i) => i + 1), filters: [], aggregation: 'min'
  })
  const draft = draftChart({ ...chart, chartType: style })
  readChart(draft, '')
  return draft
}

export function visualFileName(title: string, format: VisualFormat): string {
  const safe = title.replace(/[<>:"/\\|?*\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '-').trim()
  const name = Array.from(safe).slice(0, 96).join('').replace(/[. ]+$/, '') || 'visual'
  const reserved = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name)
  return (reserved ? '_' : '') + name + '.' + format
}
