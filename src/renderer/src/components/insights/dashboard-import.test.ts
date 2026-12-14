import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { authoredContent } from '@shared/dashboard-validation'
import { decodeWorkflow } from '@shared/workflow-transfer'
import { CSV_BYTES, importProvenance, initialMapping, parseCsv, transformCsv, type ImportMapping } from './dashboard-import'

const mapping = (overrides: Partial<ImportMapping> = {}): ImportMapping => ({ category: 0, values: [1], aggregation: 'sum', filters: [], ...overrides })

describe('CSV records', () => {
  it('reads UTF-8 BOM, CRLF, quoted commas, doubled quotes, embedded record breaks and empty final fields', () => {
    const table = parseCsv('\uFEFFRegion,Revenue,Notes\r\n"East, HQ","1,000","He said ""hi""\r\nthen left"\r\nWest,0,\r\n\r\n')
    expect(table).toEqual({
      headers: ['Region', 'Revenue', 'Notes'],
      rows: [{ line: 2, cells: ['East, HQ', '1,000', 'He said "hi"\r\nthen left'] }, { line: 4, cells: ['West', '0', ''] }]
    })
  })
  it.each([
    ['x,y\nA,"oops', /Close the quoted/], ['x,y\nA,i"nside', /inside an unquoted/],
    ['x,y\nA,"hello"x', /after a closing/], ['x,y\nA,5,6', /Line 2 has 3 fields/],
    ['x,y\nA', /Expected 2/], ['x, x\nA,1', /distinct/], ['x,\nA,1', /Name each column/],
    ['x,y\n', /at least one/], ['x;y\nA;2', /comma-separated/]
  ])('rejects an ambiguous source with an actionable error (%s)', (csv, error) => expect(() => parseCsv(csv)).toThrow(error))
  it('checks actual UTF-8 file size, rows and columns', () => {
    expect(() => parseCsv('é'.repeat(CSV_BYTES / 2 + 1))).toThrow(/1 MiB/)
    expect(() => parseCsv('x,y\n' + 'A,1\n'.repeat(10_001))).toThrow(/10,000/)
    expect(() => parseCsv(Array.from({ length: 65 }, (_, i) => 'col' + i).join(',') + '\n')).toThrow(/64 columns/)
  })
})

describe('dashboard ETL', () => {
  it('distinguishes matched rows from numeric observations, including zero, for each measure', () => {
    const t = parseCsv('Area,Revenue,Costs,Status\nA,100,٨٠,Final\nA,100,,Final\nB,0,۰,Final\nA,,30,Draft')
    const m = mapping({ values: [1, 2], filters: [{ column: 3, operation: 'equal', value: 'Final' }] })
    for (const aggregation of ['sum', 'mean', 'min', 'max'] as const) {
      const result = transformCsv(t, { ...m, aggregation })
      expect(result).toMatchObject({ matched: 3, observations: [3, 2], missing: 1 })
      if (aggregation === 'mean') expect(result.totals).toEqual([200 / 3, 40])
    }
  })
  it('allows repeating averages without rounding away the source unit', () => {
    const mean = (cells: string[]) => transformCsv(parseCsv('Cat,V\n' + cells.map(v => 'A,' + v).join('\n')), mapping({ aggregation: 'mean' }))
    expect(mean(['1', '0', '0']).totals).toEqual([1 / 3])
    expect(mean(['-0.01', '0', '0']).totals).toEqual([-0.01 / 3])
    expect(mean(['1e6', '0.01', '0']).totals).toEqual([333333.33666666667])
    for (const order of [['0.01', '-0.01', '1e15'], ['0.01', '1e15', '-0.01']])
      expect(() => mean([...order, '0', '0', '0'])).toThrow(/aggregate exceeds/)
    for (const sign of ['', '-']) {
      expect(() => mean([sign+'1e15', sign+'0.01', '0'])).toThrow(/aggregate exceeds/)
      expect(() => mean([sign+'1e15', sign+'0.01'])).toThrow(/aggregate exceeds/)
    }
  })
  it('refuses rounded sums in either a single category or the overall total, including lost cents', () => {
    for (const body of [
      'A,1000000000000000\nA,0.01',
      'A,-1e15\nB,-٠٫٠١',
      'A,0.01\nA,1e15\nB,-1e15',
      'A,9007199254740991\nA,0.01'
    ]) expect(() => transformCsv(parseCsv('Cat,V\n' + body), mapping())).toThrow(/aggregate exceeds/)
    expect(transformCsv(parseCsv('Cat,V\nA,0.001\nA,0.009\nA,0.99\nB,-1'), mapping())).toMatchObject({
      grouped: [{ label: 'A', values: [1] }, { label: 'B', values: [-1] }], totals: [0]
    })
  })
  it('reproduces the documented client kit through its real CSV mapping and workflow decoder', () => {
    const t = parseCsv(readFileSync('docs/client-kit/weekly-deliveries.csv', 'utf8'))
    const m = initialMapping(t)
    m.filters = [{ column: t.headers.indexOf('Market'), operation: 'equal', value: 'Doha' }]
    const r = transformCsv(t, m)
    expect(t.rows).toHaveLength(8)
    expect(r).toMatchObject({ matched: 4, missing: 0, totals: [200, 196], grouped: [
      { label: 'Week 1', values: [40, 38] }, { label: 'Week 2', values: [48, 46] },
      { label: 'Week 3', values: [52, 54] }, { label: 'Week 4', values: [60, 58] }
    ] })
    const importInfo = importProvenance(t, m, r, 'weekly-deliveries.csv')
    expect(authoredContent.parse({ ...r.chart, importInfo })).toEqual({ ...r.chart, importInfo })
    expect(r.totals[1]! / r.totals[0]! * 100).toBe(98)
    const shortfalls = r.grouped.map(group => group.values[0]! - group.values[1]!)
    expect(r.grouped.filter((_, i) => shortfalls[i] === Math.max(...shortfalls)).map(group => group.label)).toEqual(['Week 1', 'Week 2', 'Week 4'])
    const json = readFileSync('docs/client-kit/delivery-review.faibots-workflow.json', 'utf8')
    expect(decodeWorkflow(json, [{ id: 'local-dispatch', handle: 'dispatch' }])).toMatchObject({ name: 'Weekly delivery review', steps: [
      { kind: 'task', botId: 'local-dispatch', source: 'input' }, { kind: 'review' }, { kind: 'task', botId: 'local-dispatch', source: { stepId: 'step-1' } }
    ] })
    expect(decodeWorkflow(json, []).steps.filter(s => s.kind === 'task').map(s => s.botId)).toEqual(['', ''])
  })
  it('maps multiple measures and preserves empty cells, zero, category order and first appearance', () => {
    const table = parseCsv('Category,Planned,Delivered\nB,2,\nA,0,3\nB,4,\nC,,0\n')
    const m = initialMapping(table)
    expect(m.values).toEqual([1, 2])
    const r = transformCsv(table, m)
    expect(r.chart).toEqual({
      kind: 'chart', chartType: 'bar', seriesName: 'Planned', points: [{ label: 'B', value: 6 }, { label: 'A', value: 0 }, { label: 'C', value: null }],
      series: [{ name: 'Delivered', values: [null, 3, 0] }]
    })
    expect(r).toMatchObject({ totals: [6, 3], matched: 4, missing: 3 })
    expect(authoredContent.safeParse(r.chart).success).toBe(true)
    const info = importProvenance(table, m, r, 'hours.csv')
    const valid = (observations?: number[]) => authoredContent.safeParse({ ...r.chart, importInfo: { ...info, observations } }).success
    expect(info.observations).toEqual([3, 2])
    expect(valid(info.observations)).toBe(true)
    expect(valid()).toBe(true) // pre-coverage snapshot
    for (const invalid of [[3], [3, 1], [3, 0], [3, 2.5], [3, 5], [4, 3]]) expect(valid(invalid)).toBe(false)
  })
  it('filters source rows before validating measures and aggregates exact decimal totals', () => {
    const table = parseCsv('Category,Revenue,Office,Flag\r\nA,0.1,Doha,yes\r\nA,0.2, doHA ,Yes\r\nB,"1,234.56",Doha,yes\r\nB,broken,Muscat,yes\r\nA,5,Doha,no')
    const m = mapping({ filters: [{ column: 2, operation: 'equal', value: ' DOHA' }, { column: 3, operation: 'contains', value: 'ye' }] })
    const result = transformCsv(table, m)
    expect(result).toMatchObject({ matched: 3, grouped: [{ label: 'A', values: [0.3] }, { label: 'B', values: [1234.56] }], totals: [1234.86] })
    expect(importProvenance(table, m, result, 'C:\\synthetic\\revenues.csv')).toEqual({
      source: 'revenues.csv', inputRows: 5, matchedRows: 3, observations: [3], category: 'Category', aggregation: 'Sum', filter: 'Office equals “DOHA” AND Flag contains “ye”'
    })
    const redacted = importProvenance(table, m, result, 'revenues.csv', false)
    expect(redacted.filter).toBe('2 filters applied')
    expect(JSON.stringify(redacted)).not.toMatch(/DOHA|Flag|Office/)
  })
  it('reports weighted overall average across original numeric cells and ignores missing values', () => {
    const t = parseCsv('Category,Amount\nA,0\nA,6\nA,\nB,12\nB,\nC,\n')
    expect(transformCsv(t, mapping({ aggregation: 'mean' }))).toMatchObject({ grouped: [{ label: 'A', values: [3] }, { label: 'B', values: [12] }, { label: 'C', values: [null] }], totals: [6] })
    expect(transformCsv(t, mapping({ aggregation: 'min' })).totals).toEqual([0])
    expect(transformCsv(t, mapping({ aggregation: 'max' })).totals).toEqual([12])
  })
  it('applies inclusive numeric ranges, distinguishes blank from zero and validates surviving filter cells', () => {
    const t = parseCsv('Cat,V,Score,Status\nA,2,0,yes\nB,10,,yes\nC,1,-1,yes\nD,4,0.5,yes\nE,3,2,yes\nF,1,bad,no')
    const m = mapping({ filters: [
      { column: 2, operation: 'atLeast', value: '0' }, { column: 2, operation: 'atMost', value: '.5' },
      { column: 3, operation: 'equal', value: 'yes' }
    ] })
    expect(transformCsv(t, m)).toMatchObject({ matched: 2, totals: [6] })
    expect(() => transformCsv(t, mapping({ filters: m.filters.slice(0, 2) }))).toThrow(/Line 7, filter column “Score”/)
    expect(() => transformCsv(t, mapping({ filters: [{ column: 1, operation: 'atLeast', value: 'abc' }] }))).toThrow(/numeric threshold/)
  })
  it('accepts negatives, valid exponents, grouped decimals, and keeps 0.1 + 0.2 exact', () => {
    const t = parseCsv('Cat,V\nX,.1\nX,+.2\nY,-2e-2\nY,"-1,234.01"\nZ,0.0\n')
    expect(transformCsv(t, mapping()).totals).toEqual([-1233.73])
    expect(transformCsv(t, mapping()).grouped[0]?.values).toEqual([0.3])
    expect(transformCsv(parseCsv('Cat,V\nX,0.1\nX,0.2'), mapping({ aggregation: 'mean' })).totals).toEqual([0.15])
  })
  it('interprets ambiguous separators using the selected source convention including filter thresholds', () => {
    const t = parseCsv('Category,Value\nA,"1,234"\nB,"2,500"')
    expect(transformCsv(t, initialMapping(t)).totals).toEqual([3734])
    const decimalComma = initialMapping(t, 'comma')
    expect(transformCsv(t, decimalComma).totals).toEqual([3.734])
    expect(transformCsv(t, { ...decimalComma, filters: [{ column: 1, operation: 'atLeast', value: '2,0' }] }).totals).toEqual([2.5])
    const dotted = parseCsv('Category,Value\nA,"1.234,56"')
    expect(transformCsv(dotted, initialMapping(dotted,'comma')).totals).toEqual([1234.56])
  })
  it('supports Arabic and Persian digits, unambiguous separators and mixed-convention validation', () => {
    const t = parseCsv('الأسبوع,القيمة\nالأول,١٬٢٣٤٫٥٦\nالثاني,۰٫۴۴\nالثالث,٠')
    expect(transformCsv(t, initialMapping(t)).totals).toEqual([1235])
    expect(transformCsv(t, initialMapping(t,'comma')).totals).toEqual([1235])
    const corrupt = parseCsv('الفئة,القيمة\nالأول,١٣.٢٫٤')
    expect(() => transformCsv(corrupt, mapping())).toThrow(/single decimal and grouping convention/)
  })
  it.each(['NaN', 'Infinity', '6 kits', '"2,5"', '$17', '1e999', '1e-999', '9007199254740993', '0.1000000000000000001', '0x10', '=SUM(A1:A2)'])('blocks invalid or lossy number %s without changing it to zero', raw => {
    const t = parseCsv('K,V\nX,2\nY,' + raw)
    expect(() => transformCsv(t, mapping())).toThrow(/Line 3, column “V”/)
  })
  it('catches unsafe sum, but allows a safe average when the intermediate sum exceeds safe integer range', () => {
    const t = parseCsv('K,V\nX,9007199254740991\nX,9007199254740991')
    expect(() => transformCsv(t, mapping())).toThrow(/aggregate exceeds/)
    expect(transformCsv(t, mapping({ aggregation: 'mean' })).totals).toEqual([9007199254740991])
  })
  it('keeps category case distinct, explicitly groups repeat labels, and requires an explicit choice for blanks', () => {
    const t = parseCsv('Category,Value,Status\n A ,2,\na,4,y\nA,1,\n,7,y')
    expect(() => transformCsv(t, mapping())).toThrow(/Line 5.*blank category/)
    const byBlank = mapping({ filters: [{ column: 2, operation: 'empty', value: '' }] })
    expect(transformCsv(t, byBlank).grouped).toEqual([{ label: 'A', values: [3] }])
    const named = mapping({ filters: [{ column: 0, operation: 'present', value: '' }] })
    expect(transformCsv(t, named).grouped).toEqual([{ label: 'A', values: [3] }, { label: 'a', values: [4] }])
  })
  it('rejects incomplete mappings, empty results and all-missing measures without publishing a partial chart', () => {
    const t = parseCsv('Cat,V,Empty\nA,1,\n')
    for (const values of [[], [0], [1, 1], [-1]]) expect(() => transformCsv(t, mapping({ values }))).toThrow(/value columns/)
    expect(() => transformCsv(t, mapping({ values: [1, 2] }))).toThrow(/no numeric values/)
    expect(() => transformCsv(t, mapping({ filters: [{ column: 0, operation: 'equal', value: '' }] }))).toThrow(/filter 1/)
    expect(() => transformCsv(t, mapping({ filters: [{ column: 0, operation: 'different', value: 'A' }] }))).toThrow(/No rows match/)
  })
  it('keeps dashboard chart and snapshot metadata within storage bounds', () => {
    const t = parseCsv('Cat,V\n' + Array.from({ length: 41 }, (_, i) => 'C' + i + ',1').join('\n'))
    expect(() => transformCsv(t, mapping())).toThrow(/40 categories/)
    expect(() => transformCsv(parseCsv('Cat,V\n' + 'A'.repeat(81) + ',1'), mapping())).toThrow(/80 characters/)
    expect(() => transformCsv(parseCsv('Cat,' + 'V'.repeat(65) + '\nA,1'), mapping())).toThrow(/64 characters/)
    const info = importProvenance(t, mapping({ filters: [{ column: 0, operation: 'contains', value: 'A'.repeat(200) }] }), { matched: 1, observations: [1] }, 'x'.repeat(130))
    expect(info.source).toHaveLength(120)
    expect(info.filter).toHaveLength(160)
    expect(importProvenance(t, mapping(), { matched: 41, observations: [41] }, '')).toMatchObject({ source: 'Pasted CSV' })
  })
})
