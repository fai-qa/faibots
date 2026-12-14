import { describe, expect, it } from 'vitest'
import { comparisonExample, draftChart, readChart, sameChartData } from './chart-editor'
import { chartFromTable, visualFileName } from './visual-data'
import { imageSource } from './visual-download'
import { renderVisual } from './visual-svg'

describe('chart and diagram export', () => {
  it('leaves a visible safe warning on the artwork even with a custom subtitle', () => {
    const chart = { ...comparisonExample, importInfo: { source: 'hidden.csv', category: 'Week', aggregation: 'Sum',
      filter: 'Client XYZ', matchedRows: 12, inputRows: 30, observations: [12, 8] } }
    const draft = draftChart(chart)
    draft.style = 'line'
    draft.rows[0]!.cells[0] = '40.0'
    draft.rows[0]!.label += ' '
    expect(sameChartData(chart, draft)).toBe(true)
    draft.rows[0]!.cells[0] = ''
    expect(sameChartData(chart, draft)).toBe(false)
    const art = renderVisual({ title: 'Weekly totals', caption: 'Quarter ending', chart, sourceUnavailable: true })
    for (const svg of [art.svg, art.pngSvg]) {
      expect(svg).toContain('>Quarter ending</text>')
      expect(svg).toContain('>Refresh failed. Last saved values. Blank cells were excluded.</text>')
      expect(svg).not.toMatch(/hidden|Client XYZ|of 12 rows/)
    }
    expect(art.description).toContain('Refresh failed. Last saved values. Blank cells were excluded.')
  })
  it('paints the same vector content at the final PNG resolution, keeping preview and SVG unchanged', () => {
    const title = 'A & B <Review> 1600 × 900'
    const steps = [{ name: 'Review', detail: '' }, { name: 'Approve', detail: '' }]
    for (const art of [
      renderVisual({ title, caption: '', chart: comparisonExample }),
      renderVisual({ title, caption: '', diagram: 'process', steps }),
      renderVisual({ title, caption: '', diagram: 'timeline', steps })
    ]) {
      const preview = decodeURIComponent(imageSource(art).split(',')[1]!)
      const raster = decodeURIComponent(imageSource(art, 'png').split(',')[1]!)
      expect(preview).toBe(art.svg)
      expect(preview).toContain('width="1600" height="900" viewBox="0 0 1600 900"')
      expect(raster).toBe(preview.replace('width="1600" height="900"', 'width="3200" height="1800"'))
    }
  })

  it('reads spreadsheet and CSV headers, keeps order and gaps and never silently merges labels', () => {
    const rows = chartFromTable('Week\tTarget\tActual\r\nNorth, Doha\t1,000\t٠\r\nSouth\t4\t', 'line')
    expect(readChart(rows, 'kg')).toMatchObject({ chartType: 'line', unit: 'kg', seriesName: 'Target',
      points: [{ label: 'North, Doha', value: 1000 }, { label: 'South', value: 4 }],
      series: [{ name: 'Actual', values: [0, null] }] })
    expect(chartFromTable('Office,Revenue\n"East, HQ",21', 'bar').rows[0]?.label).toBe('East, HQ')
    expect(() => chartFromTable('Office,Revenue\nWest,1\nWest,2', 'bar')).toThrow(/distinct/)
    for (const value of ['=SUM(1)', '1e999', '0x1f', '13.2.0', 'NaN', '-Infinity', '']) {
      expect(() => chartFromTable('Office,Revenue\nWest,' + value, 'bar')).toThrow()
    }
    expect(() => chartFromTable('Office,Revenue\nWest,-34', 'donut')).toThrow(/nonnegative/)
    expect(() => chartFromTable('Office,Revenue\nWest,1,2', 'line')).toThrow(/fields/)
  })

  it('detects tabs only outside quoted fields in the first logical row', () => {
    const csv = 'Region,"Finance\t""Q2"""\r\nWest,7'
    expect(chartFromTable(csv, 'line').names).toEqual(['Finance\t"Q2"'])
    const tsv = '\uFEFF\r\n"Market,\nregion"\tRevenue\r\nEast, HQ\t18'
    expect(chartFromTable(tsv, 'bar').rows).toEqual([{ label: 'East, HQ', cells: ['18'] }])
  })

  it('exports the signed chart and its exact series without importing provenance or active markup', () => {
    const title = 'Quarter <script>alert(1)</script> & "Sales"'
    const chart = { ...comparisonExample,
      importInfo: { source: 'private.csv', inputRows: 6, matchedRows: 4, category: 'Region', aggregation: 'Sum', filter: 'Private' },
      points: [{ label: '</text><image href="x"/>', value: -1 }, { label: 'A', value: null }, { label: 'B', value: 0 }, { label: 'C', value: 5 }] }
    for (const chartType of ['bar', 'line', 'area'] as const) {
      const result = renderVisual({ title, caption: 'Q3\u0000 & reports', chart: { ...chart, chartType } })
      expect(result.svg).toContain('xmlns="http://www.w3.org/2000/svg"')
      expect(result.svg).toContain('viewBox="0 0 1600 900"')
      expect(result.svg).toContain('&lt;script&gt;')
      expect(result.svg).not.toMatch(/<script|<image|<foreignObject|<[^>]*\b(?:href|style|onload)=|\u0000|private\.csv|Private|NaN|Infinity/)
      expect(result.svg).toContain('Delivered')
      expect(result.svg).toContain('deliveries')
      expect(result.description).toContain('Planned -1')
      expect(result.description).toContain('Planned 0')
      expect(result.description).toContain('Planned unavailable')
      expect(result.description).toContain('Delivered 58')
    }
  })

  it('preserves all 40 dense points, extreme signs and reports when labels need spacing', () => {
    const points = Array.from({ length: 40 }, (_, i) => ({
      label: 'Phase ' + i + ' 💡'.repeat(20), value: (i % 2 ? 1 : -1) * Number.MAX_VALUE
    }))
    const result = renderVisual({ title: 'Peak', caption: '', chart: { kind: 'chart', points } })
    expect(result.warning).toBeTruthy()
    expect(result.svg).not.toMatch(/NaN|Infinity|�/)
    for (const point of points) expect(result.description).toContain(point.label)
  })

  it('supports a complete circular composition even at the numeric range limit', () => {
    const points = [{ label: 'One', value: Number.MAX_VALUE }, { label: 'Two', value: Number.MAX_VALUE }]
    const result = renderVisual({ title: 'Split', caption: '', chart: { kind: 'chart', chartType: 'donut', points } })
    expect(result.svg).toContain('50%')
    expect(result.svg).not.toMatch(/NaN|Infinity/)
    points[1]!.value = 0
    expect(renderVisual({ title: 'Split', caption: '', chart: { kind: 'chart', chartType: 'donut', points } }).svg).toContain('<circle')
    points[0]!.value = 0
    expect(() => renderVisual({ title: 'Split', caption: '', chart: { kind: 'chart', chartType: 'donut', points } })).toThrow(/positive total/)
    expect(() => chartFromTable('Region,Orders\nEast,0\nWest,0', 'donut')).toThrow(/positive total/)
  })

  it('shows all steps in process and timeline layouts, rejects unfinished drafts and escapes steps', () => {
    const steps = Array.from({ length: 6 }, (_, i) => ({ name: 'Phase ' + i, detail: '<script>Review & sign</script>' }))
    for (const diagram of ['process', 'timeline'] as const) {
      const visual = { title: 'Plan', caption: 'Next month', diagram, steps }
      const { svg } = renderVisual(visual)
      for (const step of steps) expect(svg).toContain(step.name)
      expect(svg).not.toMatch(/<script|NaN|Infinity/)
      expect(svg).toContain('Review &amp; sign')
      expect(() => renderVisual({ ...visual, steps: steps.slice(0, 1) })).toThrow('Include 2 to 6 steps.')
      expect(() => renderVisual({ ...visual, steps: [...steps, steps[0]!] })).toThrow('Include 2 to 6 steps.')
      expect(() => renderVisual({ ...visual, steps: [{ name: ' ', detail: '' }, steps[0]!] })).toThrow(/step/i)
      expect(() => renderVisual({ ...visual, title: '  ' })).toThrow(/title/)
    }
  })

  it('suggests safe Windows filenames with the requested extension and preserves local names', () => {
    expect(visualFileName('Work: status/plan.', 'png')).toBe('Work- status-plan.png')
    expect(visualFileName('NUL', 'svg')).toBe('_NUL.svg')
    expect(visualFileName('con.txt', 'docx')).toBe('_con.txt.docx')
    expect(visualFileName('تقرير', 'pptx')).toBe('تقرير.pptx')
    expect(visualFileName('💡'.repeat(101), 'png')).not.toMatch(/[\ud800-\udfff]/u)
  })
})
