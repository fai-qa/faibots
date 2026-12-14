import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import type { Nodes, RootContent } from 'mdast'
import { LAST_SAVED_NOTE, type DashboardReport } from '@shared/dashboard-report'
import { checkedDocument, type ExportDocument, type ExportRow, type ExportRun, type ExportSection } from '@shared/export-document'
import { parseCsv, tableDelimiter } from '@shared/dashboard-csv'
import { maskShareCredentials, sensitiveTableCell } from '../../components/chat/chat-share'
import { cardSeries, coverageNote, type ChartCard } from '../../components/insights/chart-model'
import { officeText } from '../imageOffice'

const parser = unified().use(remarkParse).use(remarkGfm)
const plain = (node: Nodes) => inline(node).map(run => run.text).join('')

// Never dereference links, render raw HTML or import images from chat.
function inline(node: Nodes, format: Omit<ExportRun, 'text'> = {}): ExportRun[] {
  if (node.type === 'delete') return [{ ...format, text: '[deleted ' + node.children.map(plain).join('') + ']' }]
  if ('children' in node) {
    const next = node.type === 'strong' ? { ...format, bold: true } : node.type === 'emphasis' ? { ...format, italic: true } : format
    return node.children.flatMap(child => inline(child, next))
  }
  if (node.type === 'image' || node.type === 'imageReference') return [{ ...format, text: node.alt || '[Image omitted]' }]
  if (node.type === 'break') return [{ text: '\n' }]
  if (node.type === 'footnoteReference') return [{ text: '[' + node.identifier + ']' }]
  if (node.type === 'inlineCode' || node.type === 'code') return [{ ...format, text: node.value, code: true }]
  return 'value' in node ? [{ ...format, text: node.value }] : []
}

/** Keep leading zeros, high-precision identifiers and formula-like strings literal. */
export function cellValue(text: string): string | number {
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text) || text.replace(/\D/g, '').length > 15) return text
  return Number(text)
}

/** Use the original cells. Converting to Markdown or chart data can lose pipes,
 * line breaks, duplicate rows and leading zeros. Never infer executable formulas. */
export function fromPastedTable(source: string): ExportDocument {
  const { headers, rows } = parseCsv(source, tableDelimiter(source))
  if (headers.length > 24 || rows.length >= 4000 || (rows.length + 1) * headers.length > 16_000)
    throw new Error('Use up to 24 columns, 4,000 rows including the header and 16,000 cells in total.')
  const cells = [headers, ...rows.map(row => row.cells)]
  // Masking a delimited string could merge cells or remove a quote. Ask for
  // cleaned input instead of silently changing a spreadsheet.
  for (const row of cells) for (const cell of row) {
    if (cell.length > 32_767) throw new Error('Use up to 32,767 characters per table cell.')
    if (cell !== officeText(cell)) throw new Error('Remove unsupported control characters from the table.')
    if (sensitiveTableCell(cell))
      throw new Error('This table may contain a password or key. Remove sensitive fields before exporting.')
  }
  const table = [headers, ...rows.map(row => row.cells.map(cellValue))]
  return checkedDocument({ title: 'faibots', sections: [{ heading: '', blocks: [{ kind: 'table', rows: table }] }] })
}

export function fromMarkdown(markdown: string): ExportDocument {
  if (!markdown.trim()) throw new Error('Add some text before exporting.')
  if (markdown.length > 180_000) throw new Error('Split your text or choose fewer messages. Use up to 180,000 characters per file.')
  const reviewed = maskShareCredentials(officeText(markdown))
  const tree = parser.parse(reviewed)
  const first = tree.children[0]
  const heading = first?.type === 'heading' && first.depth === 1 ? plain(first) : ''
  const title = heading && heading.length <= 180 ? heading : 'faibots'
  if (heading && heading.length <= 180) tree.children.shift()
  const sections: ExportSection[] = []
  let current: ExportSection = { heading: '', blocks: [] }
  function push() {
    if (current.heading || current.blocks.length) sections.push(current)
  }
  function visit(node: RootContent, prefix = '') {
    if (node.type === 'heading' && plain(node).length <= 140) {
      push()
      current = { heading: plain(node), blocks: [] }
    } else if (node.type === 'list') {
      node.children.forEach((item, i) => {
        const bullet = item.checked != null ? (item.checked ? '☑ ' : '☐ ') : node.ordered ? (i + (node.start ?? 1)) + '. ' : '• '
        item.children.forEach((child, index) => visit(child, prefix + (index ? '  ' : bullet)))
      })
    } else if (node.type === 'blockquote' || node.type === 'footnoteDefinition') {
      node.children.forEach(child => visit(child, prefix + (node.type === 'blockquote' ? '▏ ' : '[' + node.identifier + '] ')))
    } else if (node.type === 'table') {
      current.blocks.push({ kind: 'table', rows: node.children.map((row, i) =>
        row.children.map(cell => i === 0 ? plain(cell) : cellValue(plain(cell)))) })
    } else if (node.type !== 'thematicBreak' && node.type !== 'definition') {
      const runs = inline(node)
      if (prefix) runs.unshift({ text: prefix })
      if (runs.length) current.blocks.push({ kind: 'paragraph', runs })
    }
  }
  for (const node of tree.children) visit(node)
  push()
  // A draft made entirely of Markdown definitions, rules or whitespace still needs visible output.
  if (!sections.length && !heading) sections.push({ heading: '', blocks: [{ kind: 'paragraph', runs: [{ text: reviewed }] }] })
  return checkedDocument({ title, sections })
}

export function fromReport(report: DashboardReport, draw?: (chart: ChartCard, sourceUnavailable?: boolean) => string): ExportDocument {
  const sections: ExportSection[] = []
  const paragraph = (text: string) => ({ kind: 'paragraph' as const, runs: [{ text: officeText(text) }] })
  if (report.summary) sections.push({ heading: '', blocks: [paragraph(report.summary)] })
  for (const { title, content, sourceUnavailable } of report.cards) {
    const section: ExportSection = { heading: officeText(title), blocks: [] }
    if (content.kind === 'note') section.blocks.push(paragraph(content.text))
    else if (content.kind === 'number') {
      const rows: ExportRow[] = [['Measure', officeText(content.unit || 'Value')], [officeText(title), content.value]]
      if (content.comparison) rows.push([officeText(content.comparison.label), content.comparison.value])
      section.blocks.push({ kind: 'table', rows })
    } else {
      const series = cardSeries(content)
      const unit = content.unit ? ' (' + officeText(content.unit) + ')' : ''
      const rows: ExportRow[] = [['Category', ...series.map(s => officeText(s.name) + unit)]]
      content.points.forEach((p, i) => rows.push([officeText(p.label), ...series.map(s => s.values[i] ?? 'Unavailable')]))
      const info = content.importInfo
      const caption = info && officeText([info.source, info.matchedRows + ' of ' + info.inputRows + ' rows',
        info.aggregation + ' by ' + info.category, info.filter].filter(Boolean).join(' · '))
      if (draw) section.blocks.push({ kind: 'figure', data: draw(content, sourceUnavailable), caption })
      if (sourceUnavailable) section.blocks.push(paragraph(LAST_SAVED_NOTE))
      const coverage = coverageNote(content)
      if (coverage) section.blocks.push(paragraph(coverage))
      section.blocks.push({ kind: 'table', rows })
      if (caption && !draw) section.blocks.push(paragraph(caption))
    }
    sections.push(section)
  }
  return checkedDocument({ title: officeText(report.title), sections })
}
