import { cardSeries, chartCaution, chartScale, displayNumber, plottedSegments, type ChartCard } from '../../components/insights/chart-model'

import { startsRtl } from '../export-direction'

const colors = ['#195c62', '#a64f29', '#694b96', '#426732', '#3563a3', '#9e3873', '#8b7218', '#306e88']
const short = (label: string, n: number) => Array.from(label).length > n ? Array.from(label).slice(0, n - 1).join('') + '…' : label

/** A local, high-DPI rendering of the report's fixed chart values. No HTML, URLs or source files. */
export function drawFigure(chart: ChartCard, sourceUnavailable?: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 2000
  canvas.height = 1000
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Unable to draw this chart. Export to Excel for the full values.')
  const labelText = (text: string, x: number, y: number, maxWidth?: number) => {
    const previous = ctx.direction
    ctx.direction = startsRtl(text) ? 'rtl' : 'ltr'
    if (maxWidth === undefined) ctx.fillText(text, x, y)
    else ctx.fillText(text, x, y, maxWidth)
    ctx.direction = previous
  }
  ctx.textAlign = 'left'
  ctx.scale(2, 2)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, 1000, 500)
  ctx.font = '18px "Segoe UI", sans-serif'
  ctx.textBaseline = 'middle'
  const series = cardSeries(chart)
  if (chart.chartType === 'donut') {
    const max = Math.max(...chart.points.map(p => p.value ?? 0))
    const ratios = chart.points.map(p => (p.value ?? 0) / max)
    const total = ratios.reduce((a, b) => a + b, 0)
    let angle = -Math.PI / 2
    chart.points.forEach(({ label }, i) => {
      const share = ratios[i]! / total
      ctx.beginPath()
      ctx.strokeStyle = colors[i]!
      ctx.lineWidth = 72
      ctx.arc(230, 250, 150, angle, angle += 2 * Math.PI * share)
      ctx.stroke()
      const y = 250 + (i - (chart.points.length - 1) / 2) * 48
      ctx.fillStyle = colors[i]!
      ctx.fillRect(490, y - 8, 16, 16)
      ctx.fillStyle = '#1b2938'
      labelText(short(label, 30), 522, y, 325)
      labelText((share * 100).toFixed(1) + '%', 880, y)
    })
  } else {
    const scale = chartScale(series.flatMap(s => s.values))
    const left = 96, plot = 832, bottom = 417
    const step = plot / chart.points.length
    const x = (i: number) => left + (i + 0.5) * step
    const y = (v: number) => bottom - scale.fraction(v) * 330
    const zero = y(0)
    ctx.textAlign = 'right'
    for (const tick of scale.ticks) {
      ctx.fillStyle = '#425967'
      labelText(displayNumber(tick, true), left - 12, y(tick), left - 17)
      ctx.fillStyle = tick === 0 ? '#839497' : '#d8e1e1'
      ctx.fillRect(left, y(tick), plot, tick === 0 ? 2 : 1)
    }
    ctx.textAlign = 'center'
    ctx.fillStyle = '#425967'
    chart.points.forEach(({ label }, i) => {
      if (i % Math.ceil(chart.points.length / 6) === 0) labelText(short(label, 12), x(i), 453, 122)
    })
    ctx.textAlign = 'left'
    series.forEach(({ name, values }, si) => {
      const color = colors[si]!
      const slot = 970 / series.length
      ctx.fillStyle = color
      ctx.fillRect(18 + slot * si, 17, 16, 16)
      ctx.fillStyle = '#1b2938'
      labelText(short(name + (chart.unit ? ' · ' + chart.unit : ''), Math.floor(slot / 10)), 44 + slot * si, 25, slot - 40)
      ctx.strokeStyle = color
      ctx.fillStyle = color
      ctx.lineWidth = 3.5
      if (chart.chartType === 'line' || chart.chartType === 'area') {
        for (const segment of plottedSegments(values, x, y)) {
          ctx.beginPath()
          segment.forEach(({ x, y }) => ctx.lineTo(x, y))
          ctx.setLineDash([[], [10, 5], [3, 4], [14, 4, 3, 4]][si]!)
          ctx.stroke()
          if (chart.chartType === 'area') {
            ctx.lineTo(segment.at(-1)!.x, zero)
            ctx.lineTo(segment[0]!.x, zero)
            ctx.globalAlpha = 0.12
            ctx.fill()
            ctx.globalAlpha = 1
          }
          for (const p of segment) {
            ctx.beginPath()
            ctx.arc(p.x, p.y, 4.4, 0, 2 * Math.PI)
            ctx.fill()
          }
        }
      } else {
        const group = Math.min(step * 0.78, 88), bar = group / series.length
        values.forEach((value, i) => {
          if (value != null) ctx.fillRect(x(i) - group / 2 + si * bar, zero, bar * 0.91, y(value) - zero)
        })
      }
    })
  }
  const caution = chartCaution(chart, sourceUnavailable)
  if (caution) {
    ctx.fillStyle = '#425967'
    ctx.textAlign = 'left'
    ctx.font = '600 15px "Segoe UI", sans-serif'
    ctx.fillText(caution, 18, 487, 964)
  }
  return canvas.toDataURL('image/png')
}
