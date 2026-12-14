import { expect, it } from 'vitest'
import type { DashboardReport } from '@shared/dashboard-report'
import { reportHtml } from './report-html'

it('exports an offline printable report with exact values, inert labels and recorded import scope', () => {
  const report: DashboardReport = {id:'private-id',title:'خطة <script>',summary:'A & B',cardCount:3,createdAt:1,cards:[
    {title:'Attainment',updatedAt:1,content:{kind:'number',value:98,unit:'%',comparison:{label:'Goal',value:100}}},
    {title:'Notes',updatedAt:1,content:{kind:'note',text:'No <iframe> or links.'}},
    {title:'Week',updatedAt:1,content:{kind:'chart',chartType:'line',seriesName:'Planned',points:[{label:'الدوحة',value:0},{label:'Missing',value:null},{label:'Adjustment',value:-2.5}],series:[{name:'Delivered',values:[1,0,2]}],importInfo:{source:'weekly.csv',inputRows:7,matchedRows:3,category:'Week',aggregation:'Sum',filter:'Region = Doha'}}}
  ]}
  const html = reportHtml(report)
  expect(html).toContain('did not record how many rows')
  for (const text of ['خطة &lt;script&gt;','A &amp; B','98%','Goal · 100%','الدوحة','>Unavailable<','>-2.5<','>0<','3 of 7 rows','Region = Doha','@media print','scope="row"']) expect(html).toContain(text)
  expect(html).not.toMatch(/<script|<iframe|https?:\/\/|private-id|NaN|Infinity/)
})

it('distinguishes stale or incomplete reports and treats the new label as plain text', () => {
  const chart = { kind: 'chart' as const, seriesName: '<script>Costs</script>', points: [{ label: 'Doha', value: 0 }],
    importInfo: { source: 'costs.csv', matchedRows: 2, inputRows: 4, category: 'City', aggregation: 'Sum', observations: [1] } }
  const report: DashboardReport = { id: 'x', title: 'Totals', summary: '', createdAt: 1, cardCount: 1,
    cards: [{ title: 'Expenses', updatedAt: 1, sourceUnavailable: true, content: chart }] }
  const html = reportHtml(report)
  expect(html).toContain('&lt;script&gt;Costs&lt;/script&gt; available for 1 of 2 rows.')
  expect(html).toContain('last saved values')
  expect(html).not.toMatch(/<script>/)
  chart.importInfo.observations = [2]
  delete report.cards[0]!.sourceUnavailable
  expect(reportHtml(report)).not.toMatch(/last saved values|available for|Blank cells/)
})
