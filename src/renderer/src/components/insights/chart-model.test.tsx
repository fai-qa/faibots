import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { authoredContent } from '@shared/dashboard-validation'
import { DashboardChart } from './DashboardChart'
import { cardSeries, chartScale, displayNumber, inspectionIndex, plottedSegments, type ChartCard } from './chart-model'
import { comparisonExample, draftChart, readChart } from './chart-editor'
import { SavedContent } from './WorkspaceInsights'

describe('dashboard chart data', () => {
  it('opens old single-series charts and preserves every signed data point', () => {
    const old: ChartCard = { kind:'chart', points:[{label:'Prior',value:-1.2},{label:'Now',value:0}],unit:'kg' }
    expect(authoredContent.parse(old)).toEqual(old)
    expect(cardSeries(old)).toEqual([{name:'Value',values:[-1.2,0]}])
    expect(readChart(draftChart(old),'kg')).toMatchObject({chartType:'bar',points:old.points})
  })
  it('round-trips comparison data through the editor including missing and explicitly zero values', () => {
    const draft=draftChart(comparisonExample)
    draft.rows[0]!.cells[1]=''; draft.rows[1]!.cells[1]='0'
    const updated=readChart(draft,'deliveries')
    expect(updated.series?.[0]).toEqual({name:'Delivered',values:[null,0,54,58]})
    expect(draftChart(updated)).toEqual(draft)
    draft.names[1]=draft.names[0]!
    expect(() => readChart(draft,'')).toThrow(/distinct name/)
  })
  it('validates aligning lengths, unique names and compositional data before saving', () => {
    expect(authoredContent.safeParse({...comparisonExample,series:[{name:'Actual',values:[1]}]}).success).toBe(false)
    expect(authoredContent.safeParse({...comparisonExample,chartType:'donut'}).success).toBe(false)
    for (const value of [-1,null,0]) expect(authoredContent.safeParse({kind:'chart',chartType:'donut',points:[{label:'a',value}]}).success).toBe(false)
    expect(authoredContent.safeParse({kind:'chart',chartType:'donut',points:[{label:'a',value:0},{label:'b',value:2}]}).success).toBe(true)
  })
  it('scales through zero and keeps coordinates finite across mixed signs, all zeros and extreme values', () => {
    for (const vals of [[-8,4], [0,0], [-Number.MAX_VALUE,Number.MAX_VALUE], [0,Number.MIN_VALUE]]) {
      const scale=chartScale(vals)
      expect(scale.ticks).toContain(0)
      for (const value of [...vals,0]) {
        expect(scale.fraction(value)).toBeGreaterThanOrEqual(0)
        expect(scale.fraction(value)).toBeLessThanOrEqual(1)
      }
      expect(scale.ticks.every(Number.isFinite)).toBe(true)
    }
    expect(displayNumber(1.2e-22)).toBe('1.2e-22')
  })
  it('renders missing data explicitly and keeps reported zeros in the plot', () => {
    const empty: ChartCard = { kind: 'chart', points: [] }
    expect(authoredContent.safeParse(empty).success).toBe(false)
    const emptyView = renderToStaticMarkup(<DashboardChart chart={empty} label="Deliveries" />)
    expect(emptyView).toContain('No categories to display')
    expect(emptyView).not.toContain('role="slider"')
    const missing: ChartCard = { kind: 'chart', points: [{ label: 'Monday', value: null }] }
    expect(authoredContent.safeParse(missing).success).toBe(true)
    const missingView = renderToStaticMarkup(<DashboardChart chart={missing} />)
    expect(missingView).toContain('No values were reported')
    expect(missingView).toContain('Monday')
    expect(missingView).toContain('<table')
    const zero: ChartCard = { kind: 'chart', points: [{ label: 'Monday', value: 0 }] }
    expect(renderToStaticMarkup(<DashboardChart chart={zero} />)).toContain('role="slider"')
    const zeroDonut: ChartCard = { ...zero, chartType: 'donut' }
    expect(authoredContent.safeParse(zeroDonut).success).toBe(false)
    const donutView = renderToStaticMarkup(<DashboardChart chart={zeroDonut} />)
    expect(donutView).toContain('A positive value is needed to show proportions')
    expect(donutView).not.toContain('NaN')
  })
  it('breaks paths at unknown values instead of interpolating missing measurements', () => {
    expect(plottedSegments([1,null,-4,0,null],i=>i,n=>n)).toEqual([[{x:0,y:1}],[{x:2,y:-4},{x:3,y:0}]])
  })
  it('supports chart inspection without pointer precision', () => {
    expect(inspectionIndex('End',0,4)).toBe(3)
    expect(inspectionIndex('ArrowLeft',0,4)).toBe(0)
    expect(inspectionIndex('ArrowRight',2,4)).toBe(3)
    expect(inspectionIndex('Tab',2,4)).toBeNull()
    const html=renderToStaticMarkup(<DashboardChart chart={comparisonExample} label="Deliveries" />)
    expect(html).toContain('Inspect deliveries values')
    expect(html).toContain('Planned 40 deliveries, Delivered 38 deliveries')
    expect(html).toContain('Week 4')
    expect(html).toContain('<table')
  })
  it('labels KPI differences in percentage points and does not materialize a fabricated baseline', () => {
    const result=renderToStaticMarkup(<SavedContent content={{kind:'number',value:98,unit:'%',comparison:{label:'Target',value:100}}} />)
    expect(result).toContain('-2 pp')
    expect(result).toContain('Target · 100%')
    expect(renderToStaticMarkup(<SavedContent content={{kind:'number',value:98,unit:'%'}} />)).not.toContain('Target')
  })
})
