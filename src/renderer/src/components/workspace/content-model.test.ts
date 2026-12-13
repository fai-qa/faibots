import { describe, expect, it } from 'vitest'
import { contentPrompts, exportSheet, libraryDownloadName, sheetPreview, visibleItems, type LibraryItem } from './content-model'

const file: LibraryItem = { kind: 'file', id: 'f', title: 'counts.csv', source: 'Dispatch', createdAt: 2,
  file: { kind: 'sheet', id: 'f', name: 'counts.csv', source: 'Dispatch', createdAt: 2, conversationId: 'chat' } }
const page: LibraryItem = { kind: 'page', id: 'p', title: 'Accepted brief', source: 'Delivery', projectId: 'project', createdAt: 3 }
const report: LibraryItem = { kind: 'report', id: 'r', title: 'Week 1', source: 'Dashboard', createdAt: 1,
  report: { id: 'r', title: 'Week 1', summary: 'Two missed pickups', cardCount: 2, createdAt: 1 } }

describe('content library', () => {
  it('preserves document extensions, exports real CSV, and converts HTML to inert text with a single suffix', () => {
    expect(libraryDownloadName('håndoff.HTML', 'html')).toBe('håndoff.txt')
    expect(libraryDownloadName('Status.weekly.md', 'document')).toBe('Status.weekly.md')
    expect(libraryDownloadName('handoff.TXT', 'document')).toBe('handoff.TXT')
    expect(libraryDownloadName('published.markdown', 'document')).toBe('published.markdown')
    expect(libraryDownloadName('Q1:plan.tsv', 'sheet')).toBe('Q1_plan.csv')
    expect(libraryDownloadName('CON.html', 'html')).toBe('_CON.txt')
  })
  it('filters across real sources and report summaries without mixing project Pages and documents', () => {
    const all = [file, page, report]
    expect(visibleItems(all, '', 'all')).toEqual([page, file, report])
    expect(visibleItems(all, ' dispatch ', 'sheet')).toEqual([file])
    expect(visibleItems(all, 'PICKUPS', 'report')).toEqual([report])
    expect(visibleItems(all, 'Delivery', 'page')).toEqual([page])
    expect(visibleItems(all, '', 'document')).toEqual([])
  })
  it('preserves quoted and multiline sheet values, including formulas as displayed text', () => {
    expect(sheetPreview('Team,Note\r\nEast,"a, b\n""c"""\r\nWest,=A1\r\n,,', ',').rows)
      .toEqual([['Team','Note'],['East','a, b\n"c"'],['West','=A1'],['','','']])
    expect(sheetPreview('A\tB\n1\t0', '\t').rows).toEqual([['A','B'],['1','0']])
    expect(sheetPreview('', ',')).toEqual({rows:[],cropped:false})
  })
  it('bounds large previews and supplies one editable starter for each outcome', () => {
    const many = Array.from({length:26},()=>Array(20).fill('v').join(',')).join('\n')
    const preview = sheetPreview(many, ',')
    expect(preview.rows).toHaveLength(24)
    expect(preview.rows[0]).toHaveLength(16)
    expect(preview.cropped).toBe(true)
    expect(new Set(contentPrompts.map(p=>p.kind))).toEqual(new Set(['sheet','document','page','report']))
  })
  it('downloads CSV with literal formulas, quoted values and numeric negatives', () => {
    const text = 'Name\tValue\nQatar\t-4.5\nOther\t=SUM(1,2)\nEast\t  @test\nWest\t"he said ""yes"""'
    const exported = exportSheet(text, '\t')
    expect(sheetPreview(exported, ',').rows).toEqual([
      ['Name', 'Value'], ['Qatar', '-4.5'], ['Other', "'=SUM(1,2)"], ['East', "'  @test"], ['West', 'he said "yes"']
    ])
  })
})
