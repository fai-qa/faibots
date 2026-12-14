import { describe, expect, it, vi } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import type { DashboardReport } from '@shared/dashboard-report'
import { checkedDocument, pageTables } from '@shared/export-document'
import { cellValue, fromMarkdown, fromReport } from './content'
import * as bridge from '../bridge'
import { downloadDocument, downloadName } from './download'
import { createWord } from './word'
import { createWorkbook } from './excel'
import { createSlides } from './slides'

const markdown = [
  '# Plan <Q1> & Q2', '', '## Dispatch',
  '', '**Ready** for *review*. [Source](https://private.invalid) ![Logo](file:///private.png)', '',
  '1. First item', '2. Second item', '',
  '| City | Orders | Identifier | Note |', '| --- | --- | --- | --- |',
  '| الدوحة | -25.3 | 001 | =SUM(A1:A2) |', '| Paris | 0 | 1234567890123456 | +D2 |',
  '', '~~~html', '<script>alert(1)</script>', '~~~'
].join('\n')

const sample = fromMarkdown(markdown)
const report: DashboardReport = {
  title: 'Operations', summary: 'Team review', id: 'private-id', createdAt: 1234, cardCount: 3,
  cards: [
    { title: 'Spend', updatedAt: 1, content: { kind: 'number', unit: 'QAR', value: 7.5, comparison: { label: 'Plan', value: 8 } } },
    { title: 'Locations', updatedAt: 2, content: { kind: 'chart', seriesName: 'Planned', unit: '%',
      points: [{ label: 'North', value: 0 }, { label: 'South', value: null }],
      series: [{ name: 'Actual', values: [3.625, 0] }],
      importInfo: { source: 'data.csv', inputRows: 12, matchedRows: 4, category: 'City', aggregation: 'sum', filter: 'Final' }
    } },
    { title: 'Next', updatedAt: 3, content: { kind: 'note', text: 'Review actuals.' } }
  ]
}
function open(bytes: Uint8Array) {
  const parts = unzipSync(bytes)
  const get = (key: string) => strFromU8(parts[key]!)
  expect(get('[Content_Types].xml')).toContain('application/vnd.openxmlformats-officedocument.')
  expect(get('_rels/.rels')).toContain('officeDocument')
  for (const key of Object.keys(parts).filter(key => /\.(rels|xml)$/.test(key))) {
    expect(get(key)).not.toMatch(/TargetMode="External"|<script>|private\.invalid|private\.png|vbaProject|<a:hlinkClick|<w:hyperlink|<f[ >]/)
  }
  return { parts, get }
}

describe('offline review exports', () => {
  it('waits for the previous PDF and skips closed dialogs without downloading stale results', async () => {
    const first = new AbortController(), skipped = new AbortController(), retry = new AbortController()
    let finish!: (bytes: Uint8Array) => void
    const printing = new Promise<Uint8Array>(resolve => { finish = resolve })
    const ipc = vi.spyOn(bridge, 'invoke').mockReturnValueOnce(printing).mockRejectedValueOnce(new Error('Retry reached printer'))
    try {
      const initial = downloadDocument('pdf', '# Initial', first.signal)
      await Promise.resolve()
      first.abort()
      const closed = downloadDocument('pdf', '# Closed', skipped.signal)
      skipped.abort()
      const next = downloadDocument('pdf', '# Retry', retry.signal)
      await Promise.resolve()
      expect(ipc).toHaveBeenCalledTimes(1)
      finish(new Uint8Array([1]))
      await expect(next).rejects.toThrow('Retry reached printer')
      await Promise.all([initial, closed])
      expect(ipc).toHaveBeenCalledTimes(2)
      expect(ipc).toHaveBeenLastCalledWith('export:pdf', expect.objectContaining({ title: 'Retry' }))
    } finally { ipc.mockRestore() }
  })

  it('retains deletion meaning and masks Markdown credentials in the print model and all Office packages', async () => {
    const doc = fromMarkdown([
      '# Decision', '', '**API key**: SYNTHETIC_ONLY', '', '~~Reject budget~~ Approve budget',
      '', '| Field | Value |', '| --- | --- |', '|password|SYNTHETIC_ONLY|',
      '|**API key**:SYNTHETIC_ONLY|Retained|', '', '|Place|Password|', '|---|---|',
      '|East|SYNTHETIC_ONLY|', '|-|-|', '|West|SYNTHETIC_ONLY|',
      '', 'password =', 'SYNTHETIC_ONLY|WRAPPED_ONLY | KeepProse',
      '', 'Field|Result', '---|---', '**API key** =', 'WRAPPED_ONLY|KeepCell',
      '| Service | password =', '| PublicLabel | "WRAPPED_ONLY|QUOTED_ONLY" |'
    ].join('\n'))
    const contents = [JSON.stringify(doc)]
    for (const file of [await createWord(doc), createWorkbook(doc), await createSlides(doc)]) {
      const { parts, get } = open(file)
      contents.push(Object.keys(parts).filter(name => name.endsWith('.xml')).map(get).join('\n'))
    }
    for (const text of contents) {
      expect(text).not.toContain('SYNTHETIC_ONLY')
      expect(text).not.toContain('WRAPPED_ONLY')
      expect(text).not.toContain('QUOTED_ONLY')
      expect(text).toContain('PublicLabel')
      expect(text).toContain('KeepProse')
      expect(text).toContain('KeepCell')
      expect(text).toContain('Retained')
      expect(text).toContain('[deleted Reject budget]')
      expect(text).toContain('Approve budget')
      expect(text.match(/\[credential removed\]/g)?.length).toBeGreaterThanOrEqual(2)
    }
  })

  it('reopens Word with editable headings, emphasis, lists, a repeating table header and inert code', async () => {
    const { get } = open(await createWord(sample))
    const xml = get('word/document.xml')
    for (const text of ['Plan &lt;Q1&gt; &amp; Q2', 'Dispatch', '1. ', 'Second item', 'الدوحة', '=SUM(A1:A2)', '&lt;script&gt;']) {
      expect(xml).toContain(text)
    }
    expect(xml).toMatch(/<w:tbl>/)
    expect(xml).toContain('<w:tblHeader')
    expect(xml).toContain('<w:b')
    expect(xml).toContain('<w:i')
  })

  it('reopens Excel with a filtered numeric table, keeping identifiers, blanks and formulas literal', () => {
    const { get } = open(createWorkbook(sample))
    expect(get('xl/workbook.xml')).toContain('name="Table 1"')
    expect(get('xl/worksheets/sheet1.xml')).toContain('Ready for review.')
    const xml = get('xl/worksheets/sheet2.xml')
    expect(xml).toContain('<autoFilter ref="A1:D3"')
    expect(xml).toContain('<v>-25.3</v>')
    expect(xml).toContain('<v>0</v>')
    for (const value of ['001', '1234567890123456', '=SUM(A1:A2)', '+D2']) expect(xml).toContain('>' + value + '</t>')
    expect(cellValue('1e75')).toBe('1e75')
    expect(cellValue('@cmd')).toBe('@cmd')
    expect(cellValue('-27')).toBe(-27)
  })

  it('breaks long PowerPoint sections across slides without dropping the tail or changing the table to a picture', async () => {
    const doc = fromMarkdown(markdown + '\n\n' + 'Review orders. '.repeat(160) + 'End.')
    const { parts, get } = open(await createSlides(doc))
    const slides = Object.keys(parts).filter(path => /ppt\/slides\/slide\d+\.xml/.test(path))
    expect(slides.length).toBeGreaterThan(4)
    const xml = slides.map(get).join('')
    expect(xml).toContain('End.')
    expect(xml).toContain('<a:tbl>')
    expect(xml).toContain('الدوحة')
    expect(xml).toContain('=SUM(A1:A2)')
    expect(xml).toContain('Plan &lt;Q1&gt; &amp; Q2')
  })

  it('exports the report snapshot with numeric comparisons, all series, gaps and source context', () => {
    const data = fromReport(report)
    expect(JSON.stringify(data)).not.toContain('private-id')
    const { get } = open(createWorkbook(data))
    expect(get('xl/worksheets/sheet1.xml')).toContain('4 of 12 rows')
    expect(get('xl/worksheets/sheet1.xml')).toContain('did not record how many rows')
    const measure = get('xl/worksheets/sheet2.xml')
    expect(measure).toContain('<v>7.5</v>')
    expect(measure).toContain('Plan')
    const series = get('xl/worksheets/sheet3.xml')
    for (const value of ['Actual (%)', 'Planned (%)', 'Unavailable', '<v>0</v>', '<v>3.625</v>']) expect(series).toContain(value)
  })

  it('repeats the first column on wide pages and pads a sparse last row', () => {
    expect(pageTables([['City', 'A', 'B', 'C', 'D'], ['Doha', 0, 1, 2]], 3)).toEqual([
      [['City', 'A', 'B'], ['Doha', 0, 1]],
      [['City', 'C', 'D'], ['Doha', 2, '']]
    ])
  })

  it('identifies the specific limit when a file is too large', () => {
    const table = (rows: string[][]) => ({ kind: 'table', rows })
    const check = (blocks: unknown[]) => checkedDocument({ title: 'Limits', sections: [{ heading: '', blocks }] })
    expect(() => check([table(Array(4001).fill(['a', 'b']))])).toThrow(/4,000 rows.*header/)
    expect(() => check([table([Array(25).fill('a')])])).toThrow(/24 columns/)
    expect(() => check([table([['a'.repeat(32768)]])])).toThrow(/32,767 characters/)
    expect(() => check([table(Array(4000).fill(['a', 'b', 'c', 'd', 'e']))])).toThrow(/16,000 table cells/)
    expect(() => check(Array(4001).fill({ kind: 'paragraph', runs: [{ text: 'a' }] }))).toThrow(/4,000 paragraphs/)
    const caption = { kind: 'figure', caption: 'Data', data: 'data:image/png;base64,iVBORw0KGgoA' }
    expect(() => check([{ kind: 'paragraph', runs: [{ text: 'A'.repeat(299_992) }] }, caption])).toThrow(/too large/)
    const lines = fromMarkdown('~~~\n' + '\n'.repeat(160_000) + '~~~')
    expect(() => createWorkbook(lines)).toThrow(/Overview sheet.*16,000 rows/)
  })

  it('uses local Windows-safe names and refuses oversized drafts without silent truncation', () => {
    expect(downloadName('../../CON\u202e.zip', 'docx')).toBe('faibots-CON-zip.docx')
    expect(downloadName('خطة العمل', 'pdf')).toBe('faibots-خطة-العمل.pdf')
    expect(() => fromMarkdown(' ')).toThrow(/some text/)
    expect(() => fromMarkdown('A'.repeat(180_001))).toThrow(/fewer messages/)
  })
})
