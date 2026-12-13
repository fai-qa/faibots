import type { LibraryFile } from '@shared/content-library'
import type { ReportSummary } from '@shared/dashboard-report'

export type LibraryCategory = 'all' | 'sheet' | 'document' | 'page' | 'report'
export type LibraryItem =
  | { kind: 'file'; file: LibraryFile; id: string; title: string; source: string; createdAt: number }
  | { kind: 'page'; projectId: string; id: string; title: string; source: string; createdAt: number }
  | { kind: 'report'; report: ReportSummary; id: string; title: string; source: string; createdAt: number }

export function libraryCategory(item: LibraryItem): Exclude<LibraryCategory, 'all'> {
  if (item.kind !== 'file') return item.kind
  return item.file.kind === 'html' ? 'page' : item.file.kind
}

export function visibleItems(items: LibraryItem[], query: string, category: LibraryCategory): LibraryItem[] {
  const term = query.trim().toLowerCase()
  return items.filter(item => (category === 'all' || libraryCategory(item) === category)
    && (!term || [item.title, item.source, item.kind === 'report' ? item.report.summary : ''].some(s => s.toLowerCase().includes(term))))
    .sort((a, b) => b.createdAt - a.createdAt || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
}

/** Parse without evaluating formulas, including quoted separators and multiline fields. */
function* sheetRows(source: string, delimiter: string): Generator<string[]> {
  const text = source.replace(/^\uFEFF/, '')
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++ }
      else if (quoted || !cell) quoted = !quoted
      else cell += ch
    } else if (!quoted && ch === delimiter) { row.push(cell); cell = '' }
    else if (!quoted && (ch === '\n' || ch === '\r')) {
      row.push(cell); yield row
      row = []; cell = ''
      if (ch === '\r' && text[i + 1] === '\n') i++
    } else cell += ch
  }
  if (row.length || cell.length || (text.length > 0 && !/[\r\n]$/.test(text))) { row.push(cell); yield row }
}

export function sheetPreview(text: string, delimiter: string): { rows: string[][]; cropped: boolean } {
  const rows: string[][] = []
  let cropped = false
  for (const row of sheetRows(text, delimiter)) {
    if (rows.length === 24) return { rows, cropped: true }
    if (row.length > 16 || row.some(cell => cell.length > 400)) cropped = true
    rows.push(row.slice(0, 16).map(cell => cell.slice(0, 400)))
  }
  return { rows, cropped }
}

// Spreadsheet tools interpret formula prefixes even in quoted CSV fields.
export function exportSheet(text: string, delimiter: string): string {
  const records: string[] = []
  for (const row of sheetRows(text, delimiter)) {
    records.push(row.map(cell => {
      const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(cell)
      const literal = !numeric && /^(?:[\s\u0000-\u001f\uFEFF]*[=+@-]|[\t\r\n])/.test(cell) ? "'" + cell : cell
      return '"' + literal.replaceAll('"', '""') + '"'
    }).join(','))
  }
  return records.join('\r\n')
}

export function libraryDownloadName(name: string, kind: LibraryFile['kind']): string {
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_')
  const extension = kind === 'sheet' ? '.csv' : kind === 'document' ? clean.match(/\.(?:markdown|md|txt)$/i)?.[0] ?? '.txt' : '.txt'
  let stem = clean.replace(/\.[^.]*$/, '').slice(0, 120).replace(/[. ]+$/, '') || 'file'
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = '_' + stem
  return stem + extension
}

export const contentPrompts = [
  { title: 'Comparison sheet', kind: 'sheet', text: 'Compare the options I provide. Ask for any missing figures and units, then use the write_file tool to save a CSV named comparison.csv with one row per option and clearly labeled columns.\n\nMy options and figures: ' },
  { title: 'Decision memo', kind: 'document', text: 'Prepare a one-page decision memo from the facts below. Separate the recommendation, evidence, and open questions. Use the write_file tool to save decision-memo.md for my review.\n\nMy brief: ' },
  { title: 'Project Page', kind: 'page', text: 'Use the facts below to prepare a project handoff as a work brief. Give me the scope, decisions and next steps to review. After I accept the result I can save it as a project Page.\n\nProject and facts: ' },
  { title: 'Status report', kind: 'report', text: 'Help me prepare a status report. Ask for the reporting period, goals and actuals. Use my confirmed figures to create dashboard cards for the key numbers, comparisons and outstanding decisions so I can review them and publish a report.\n\nMy reporting period and figures: ' }
] as const
