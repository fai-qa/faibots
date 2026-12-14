import { LAST_SAVED_NOTE, type DashboardReport, type ReportCard } from '@shared/dashboard-report'
import { cardSeries, chartScale, coverageNote, displayNumber, plottedSegments, type ChartCard } from './chart-model'

import { startsRtl } from '../../lib/export-direction'

const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]!)
const colors = ['#185c62', '#9a4a22', '#645289', '#426143']
const dashes = ['', '7 3', '2 3', '8 3 2 3']

function figure(chart: ChartCard, title: string) {
  const series = cardSeries(chart)
  const scale = chartScale(series.flatMap(s => s.values))
  const left = 62, top = 14, bottom = 169, width = 600, plot = width-left-12
  const step = plot / chart.points.length
  const x = (i: number) => left+(i+.5)*step
  const y = (v: number) => bottom-scale.fraction(v)*(bottom-top)
  const zero = y(0)
  const value = (n: number | null) => n === null ? 'Unavailable' : escape(displayNumber(n))
  const header = series.map(s => '<th scope="col" dir="auto">'+escape(s.name)+'</th>').join('')
  const rows = chart.points.map((p,i) => '<tr><th scope="row" dir="auto">'+escape(p.label)+'</th>'+series.map(s => '<td>'+value(s.values[i] ?? null)+'</td>').join('')+'</tr>').join('')
  const key = series.map((s,i) => '<span dir="auto"><i style="background:'+colors[i]+'"></i>'+escape(s.name)+'</span>').join('')
  const axes = scale.ticks.map(t => '<line x1="'+left+'" x2="588" y1="'+y(t)+'" y2="'+y(t)+'" stroke="'+(t === 0 ? '#758083' : '#dae0df')+'"/><text x="55" y="'+(y(t)+4)+'" text-anchor="end">'+escape(displayNumber(t,true))+'</text>').join('')
  const labels = chart.points.map((p,i) => i % Math.max(1,Math.ceil(chart.points.length/6)) === 0 ? '<text x="'+x(i)+'" y="190" text-anchor="middle"'+(startsRtl(p.label) ? ' direction="rtl"' : '')+'>'+escape(Array.from(p.label).slice(0,11).join('')+(Array.from(p.label).length>11 ? '…' : ''))+'</text>' : '').join('')
  // A print-friendly comparison chart accompanies the exact values. Composition uses a share column.
  let visual: string
  if (chart.chartType === 'donut') {
    const largest = Math.max(...chart.points.map(p => p.value ?? 0))
    const normalized = chart.points.map(p => largest ? (p.value ?? 0)/largest : 0)
    const sum = normalized.reduce((a,b) => a+b,0)
    visual = '<div class="shares">'+chart.points.map((p,i) => {
      const pct = sum ? normalized[i]!/sum*100 : 0
      return '<div><span dir="auto">'+escape(p.label)+'</span><meter min="0" max="100" value="'+pct+'"></meter><b>'+escape(pct.toLocaleString(undefined,{maximumFractionDigits:1}))+'%</b></div>'
    }).join('')+'</div>'
  } else {
    const marks = series.map((s,si) => {
      if (chart.chartType === 'line' || chart.chartType === 'area') return plottedSegments(s.values,x,y).map(segment => {
        const path = segment.map((p,i) => (i ? 'L' : 'M')+p.x+' '+p.y).join(' ')
        const fill = chart.chartType === 'area' ? '<path d="'+path+' L'+segment.at(-1)!.x+' '+zero+' L'+segment[0]!.x+' '+zero+' Z" fill="'+colors[si]+'" opacity=".09"/>' : ''
        return fill+'<path d="'+path+'" fill="none" stroke="'+colors[si]+'" stroke-width="2.6" stroke-dasharray="'+dashes[si]+'"/>'+segment.map(p => '<circle cx="'+p.x+'" cy="'+p.y+'" r="2.4" fill="'+colors[si]+'"/>').join('')
      }).join('')
      const group = Math.min(step*.78,56), bar = group/series.length
      return s.values.map((v,i) => v === null ? '' : '<rect x="'+(x(i)-group/2+si*bar)+'" y="'+Math.min(zero,y(v))+'" width="'+(bar*.9)+'" height="'+Math.abs(zero-y(v))+'" fill="'+colors[si]+'" rx="1"/>').join('')
    }).join('')
    visual = '<div class="key">'+key+'</div><svg role="img" aria-label="'+escape(title)+'" viewBox="0 0 600 205"><title>'+escape(title)+'</title>'+axes+marks+labels+'</svg>'
  }
  const info = chart.importInfo
  const source = info ? '<p class="meta">'+escape(info.source)+' · '+info.matchedRows+' of '+info.inputRows+' rows · '+escape(info.aggregation)+' by '+escape(info.category)+(info.filter ? ' · '+escape(info.filter) : '')+'</p>' : ''
  const note = coverageNote(chart)
  const warning = note ? '<p><strong>'+escape(note)+'</strong></p>' : ''
  return visual+warning+source+'<div class="data"><table><caption>Chart values'+(chart.unit ? ' · '+escape(chart.unit) : '')+'</caption><thead><tr><th scope="col">Category</th>'+header+'</tr></thead><tbody>'+rows+'</tbody></table></div>'
}

function cardBody(card: ReportCard) {
  const c = card.content
  if (c.kind === 'chart') return (card.sourceUnavailable ? '<p><strong>'+LAST_SAVED_NOTE+'</strong></p>' : '') + figure(c,card.title)
  if (c.kind === 'note') return '<p class="note" dir="auto">'+escape(c.text)+'</p>'
  const format = (n: number) => escape(displayNumber(n))+(c.unit === '%' ? '%' : c.unit ? ' '+escape(c.unit) : '')
  return '<p class="number">'+format(c.value)+'</p>'+(c.comparison ? '<p class="baseline" dir="auto">'+escape(c.comparison.label)+' · '+format(c.comparison.value)+'</p>' : '')
}

export function reportHtml(report: DashboardReport) {
  const date = (ms: number) => escape(new Date(ms).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}))
  const sections = report.cards.map(c => '<section><h2 dir="auto">'+escape(c.title)+'</h2>'+cardBody(c)+'<footer>Card saved '+date(c.updatedAt)+'</footer></section>').join('')
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'"><title>'+escape(report.title)+'</title><style>'+
    '*{box-sizing:border-box}html{font:16px/1.52 system-ui,sans-serif;color:#192123;background:white}body{margin:0}main{max-width:850px;margin:auto;padding:clamp(18px,5vw,62px)}header{border-top:5px solid #24575a;border-bottom:1px solid #b9c6c5;padding:1.25rem 0 1.7rem}.meta,footer,caption,.baseline{color:#46575a;font-size:.82rem}.meta{display:flex;align-items:baseline;justify-content:space-between;gap:1rem;flex-wrap:wrap}.brand{font-weight:750;letter-spacing:-.05em;color:#174e51;font-size:1.2rem}h1,h2,p{overflow-wrap:anywhere}h1{font-size:clamp(2rem,6vw,3.6rem);letter-spacing:-.055em;line-height:1.06;margin:1.2rem 0 .5rem}header p,.note{white-space:pre-wrap;unicode-bidi:plaintext;margin:.75rem 0 0}section{padding:1.55rem 0;border-bottom:1px solid #cbd3d2}h2{letter-spacing:-.028em;line-height:1.2;font-size:1.35rem;margin:0 0 1rem}footer{margin-top:.9rem}.number{font-size:clamp(2.35rem,7vw,4.2rem);font-weight:660;line-height:1;margin:.3rem 0;letter-spacing:-.05em;font-variant-numeric:tabular-nums}.baseline{margin:.65rem 0}.data{overflow-x:auto}.key,.key span{display:flex;align-items:center;flex-wrap:wrap;gap:1rem}.key span{gap:.4rem;font-size:.82rem}.key i{width:.65rem;height:.65rem;border-radius:2px}.shares>div{display:grid;grid-template-columns:1fr 2fr 4rem;align-items:center;gap:1rem}meter{width:100%;accent-color:#185c62}svg{width:100%;height:auto;display:block;margin-top:.5rem}svg text{font:11px system-ui;fill:#394b4d}table{width:100%;border-collapse:collapse;font-size:.88rem;font-variant-numeric:tabular-nums}caption{text-align:left;margin:.75rem 0 .3rem}th,td{padding:.45rem .55rem;text-align:right;border-bottom:1px solid #dde3e2}th:first-child{text-align:left;overflow-wrap:anywhere}th[scope=row]{font-weight:500}thead{background:#edf2f1}@media print{main{max-width:none;padding:0}section{break-inside:auto}h2,caption,thead{break-after:avoid}svg,.number,tr{break-inside:avoid}thead{display:table-header-group}.data{overflow:visible}*{print-color-adjust:exact}}'+
    '</style></head><body><main><header><div class="meta"><span class="brand">fai</span><time datetime="'+new Date(report.createdAt).toISOString()+'">'+date(report.createdAt)+'</time></div><h1 dir="auto">'+escape(report.title)+'</h1>'+(report.summary ? '<p dir="auto">'+escape(report.summary)+'</p>' : '')+'</header>'+sections+'</main></body></html>'
}
