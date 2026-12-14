import { cardSeries, chartCaution, chartScale, displayNumber, plottedSegments, type ChartCard } from './chart-model'

import { startsRtl } from '../../lib/export-direction'

export interface DiagramStep { name: string; detail: string }
export type DiagramStyle = 'process' | 'timeline'
type Visual = { title: string; caption: string } & (
  { chart: ChartCard; sourceUnavailable?: boolean } | { diagram: DiagramStyle; steps: DiagramStep[] }
)
export interface Artwork { svg: string; pngSvg: string; title: string; description: string; warning: string }

export const visualWidth = 1600
export const visualHeight = 900
export const pngWidth = visualWidth * 2
export const pngHeight = visualHeight * 2
const ink = '#17293D', muted = '#485E72', pale = '#EDF3F7', rule = '#D5DFE7'
const colors = ['#1765B3', '#007B70', '#B85012', '#77429D', '#C23D65', '#597520', '#8B623A', '#53657B']
const dashes = ['', '18 8', '5 7', '22 7 5 7']
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff\ud800-\udfff]/gu, '�').replace(/\s+/g, ' ').trim()
const xml = (s: string) => clean(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' })[c]!)

// All attribute values come from the layout. User input only enters escaped text nodes.
class Figure {
  parts: string[] = []
  warnings = new Set<string>()
  private context = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d')

  rect(x: number, y: number, w: number, h: number, fill: string, r = 0) {
    this.parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" rx="${r}"/>`)
  }
  line(x: number, y: number, x2: number, y2: number, color = rule, width = 2) {
    this.parts.push(`<line x1="${x}" y1="${y}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}"/>`)
  }
  circle(x: number, y: number, r: number, color: string) {
    this.parts.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`)
  }
  measure(s: string, size: number, bold = false) {
    if (!this.context) return Array.from(s).length * size * .62
    this.context.font = `${bold ? 'bold ' : ''}${size}px Arial`
    return this.context.measureText(s).width * 1.04
  }
  /** Fit labels into reserved boxes with whole-word wrapping and grapheme-safe ellipses. */
  text(raw: string, x: number, cy: number, width: number, size: number, options: {
    bold?: boolean; color?: string; align?: 'start' | 'middle' | 'end'; lines?: number
  } = {}) {
    const { bold, color = ink, align = 'start', lines = 1 } = options
    const label = clean(raw)
    if (!label) return
    // start and end are relative to text direction. Preserve the physical edge of each box.
    const rtl = startsRtl(label)
    const anchor = !rtl || align === 'middle' ? align : align === 'start' ? 'end' : 'start'
    const rows = [label]
    if (lines === 2 && this.measure(label, size, bold) > width) {
      const words = label.split(' ')
      let best = Infinity
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ')
        const longest = Math.max(this.measure(a, size, bold), this.measure(b, size, bold))
        if (longest < best) { best = longest; rows[0] = a; rows[1] = b }
      }
    }
    const needed = Math.max(...rows.map(row => this.measure(row, size, bold)))
    const font = Math.max(20, Math.floor(size * Math.min(1, width / needed)))
    rows.forEach((row, i) => {
      if (this.measure(row, font, bold) > width) {
        const graphemes = Array.from(new Intl.Segmenter().segment(row), g => g.segment)
        while (graphemes.length && this.measure(graphemes.join('') + '…', font, bold) > width) graphemes.pop()
        row = graphemes.join('') + '…'
        this.warnings.add('Some labels are shortened. Edit them to show the full text.')
      }
      const y = cy + (i - (rows.length - 1) / 2) * font * 1.12 + font * .34
      this.parts.push(`<text x="${x}" y="${y}" font-size="${font}" font-weight="${bold ? 700 : 400}" fill="${color}" text-anchor="${anchor}"${rtl ? ' direction="rtl"' : ''}>${xml(row)}</text>`)
    })
  }
}

function graph(fig: Figure, chart: ChartCard) {
  const series = cardSeries(chart)
  const n = chart.points.length
  const scale = chartScale(series.flatMap(s => s.values))
  const numberWidth = Math.max(...series.flatMap(s => s.values.map(v => v == null ? 0 : fig.measure(displayNumber(v), 21, true))))
  const nameWidth = Math.max(...series.map(s => fig.measure(s.name, 25, true)))
  const gutter = Math.max(142, Math.min(380, 56 + nameWidth))
  // For dense plots, trade the table for a legend and sampled category labels.
  const table = n <= 10 && (1472 - gutter) / n >= numberWidth + 16
  const left = 64 + (table ? gutter : 142), right = 1536
  const top = table ? 230 : 293, bottom = table ? 765 - 48 * series.length : 757
  const step = (right - left) / n
  const x = (i: number) => left + (i + .5) * step
  const y = (v: number) => bottom - scale.fraction(v) * (bottom - top)
  const zero = y(0)
  const line = chart.chartType === 'line' || chart.chartType === 'area'
  for (const tick of scale.ticks) {
    fig.line(left, y(tick), right, y(tick), tick === 0 ? '#8193A4' : rule, tick === 0 ? 3 : 2)
    fig.text(displayNumber(tick, true), left - 18, y(tick), left - 65, 24, { align: 'end', color: muted })
  }
  const labels = Math.min(10, n)
  if (n > labels) fig.warnings.add(`All ${n} categories are plotted. The axis shows ${labels} labels.`)
  const indices = Array.from({ length: labels }, (_, i) => Math.round(i * (n - 1) / Math.max(1, labels - 1)))
  indices.forEach((i, position) => {
    const previous = indices[position - 1], next = indices[position + 1]
    const width = Math.min(340, previous === undefined ? 2 * (x(i) - 64) : x(i) - x(previous),
      next === undefined ? 2 * (1576 - x(i)) : x(next) - x(i)) - 12
    fig.text(chart.points[i]!.label, x(i), bottom + 47, width, 25, { align: 'middle', lines: 2 })
  })

  series.forEach(({ name, values }, si) => {
    const color = colors[si]!
    const dash = dashes[si] ? ` stroke-dasharray="${dashes[si]}"` : ''
    const group = Math.min(220, step * .76), bar = group / series.length
    const row = table ? bottom + 116 + 48 * si : 234
    const key = table ? 78 : 64 + (1472 / series.length) * si
    if (table) {
      if (si % 2 === 0) fig.rect(64, row - 24, 1472, 48, pale, 7)
      values.forEach((value, i) => fig.text(value === null ? '—' : displayNumber(value), x(i), row, step - 8, 26, {
        bold: true, align: 'middle', color: value === null ? muted : ink
      }))
    }
    if (line) fig.parts.push(`<path d="M${key} ${row}h36" stroke="${color}" stroke-width="6"${dash}/>`)
    else fig.rect(key, row - 10, 20, 20, color, 4)
    const offset = line ? 46 : 32
    fig.text(name, key + offset, row, (table ? gutter - 18 : 1472 / series.length - 16) - offset, 25, { bold: true })

    if (line) {
      for (const run of plottedSegments(values, x, y)) {
        const path = run.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ')
        if (chart.chartType === 'area') fig.parts.push(`<path d="${path} L${run.at(-1)!.x} ${zero} L${run[0]!.x} ${zero}Z" fill="${color}" opacity=".13"/>`)
        fig.parts.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="6" stroke-linejoin="round"${dash}/>`)
        for (const p of run) {
          fig.circle(p.x, p.y, 9, '#FFFFFF')
          fig.circle(p.x, p.y, 6.5, color)
        }
      }
    } else values.forEach((v, i) => {
      if (v === null) return
      const height = Math.abs(y(v) - zero)
      const start = x(i) - group / 2 + (si + .05) * bar
      if (v === 0) fig.line(start, zero, start + bar * .9, zero, color, 5)
      else fig.rect(start, Math.min(y(v), zero), bar * .9, height, color, Math.min(7, bar / 6, height / 4))
    })
  })
}

function donut(fig: Figure, chart: ChartCard) {
  const { points } = chart
  const largest = Math.max(...points.map(p => p.value!))
  if (largest <= 0 || points.some(({ value }) => value === null || !Number.isFinite(value) || value < 0)) {
    throw new Error('Use nonnegative values with a positive total for a composition chart.')
  }
  const scaled = points.map(p => p.value! / largest)
  const sum = scaled.reduce((total, n) => total + n, 0)
  const cx = 396, cy = 536, radius = 285
  const point = (angle: number) => `${cx + radius * Math.cos(angle)} ${cy + radius * Math.sin(angle)}`
  let start = -Math.PI / 2
  const rowHeight = Math.min(112, 576 / points.length)
  const header = cy - points.length * rowHeight / 2 - 28
  fig.text(chart.seriesName ?? 'Value', 792, header, 540, 26, { color: muted, bold: true })
  fig.text('Share', 1532, header, 170, 26, { color: muted, bold: true, align: 'end' })
  points.forEach(({ label, value }, i) => {
    const fraction = scaled[i]! / sum
    const end = start + fraction * 2 * Math.PI
    const color = colors[i]!
    if (fraction === 1) fig.circle(cx, cy, radius, color)
    else if (fraction > 0) fig.parts.push(`<path d="M${cx} ${cy} L${point(start)} A${radius} ${radius} 0 ${fraction > .5 ? 1 : 0} 1 ${point(end)} Z" fill="${color}" stroke="white" stroke-width="3"/>`)
    start = end
    const row = header + 28 + rowHeight * i
    const mid = row + rowHeight / 2
    fig.line(748, row, 1536, row)
    fig.rect(748, mid - 12, 24, 24, color, 5)
    fig.text(label, 792, mid, 266, 27, { lines: 2 })
    fig.text(displayNumber(value!), 1370, mid, 300, 27, { align: 'end' })
    const percent = value! > 0 && fraction < .0005 ? '<0.1' : (fraction * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })
    fig.text(percent + '%', 1532, mid, 150, 30, { bold: true, align: 'end' })
  })
  fig.circle(cx, cy, 175, 'white')
  fig.text('100%', cx, cy, 300, 74, { align: 'middle', bold: true })
}

function timeline(fig: Figure, steps: DiagramStep[]) {
  const pitch = Math.min(178, 652 / steps.length)
  const first = 536 - (steps.length - 1) * pitch / 2
  fig.line(128, first, 128, first + (steps.length - 1) * pitch, '#A4C6E7', 6)
  steps.forEach(({ name, detail }, i) => {
    const y = first + i * pitch
    if (i) fig.line(211, y - pitch / 2, 1536, y - pitch / 2)
    fig.circle(128, y, 35, colors[0]!)
    fig.text(String(i + 1), 128, y, 60, 31, { align: 'middle', bold: true, color: 'white' })
    fig.text(name, 211, y, detail ? 468 : 1300, 36, { lines: 2, bold: true })
    fig.text(detail, 722, y, 814, 32, { lines: 2, color: muted })
  })
}

function processFlow(fig: Figure, steps: DiagramStep[]) {
  const rows = steps.length > 3 ? 2 : 1
  const cols = Math.ceil(steps.length / rows)
  const gap = 84, w = (1472 - gap * (cols - 1)) / cols
  const h = rows === 1 ? 388 : 272
  const first = 536 - (rows * h + (rows - 1) * gap) / 2
  steps.forEach(({ name, detail }, i) => {
    const lower = i >= cols, col = lower ? 2 * cols - i - 1 : i
    const x = 64 + col * (w + gap), y = first + (lower ? h + gap : 0)
    const color = i === steps.length - 1 ? colors[1]! : colors[0]!
    if (i) {
      const turn = i === cols
      const rotation = turn ? 90 : lower ? 180 : 0
      const ax = turn ? x + w / 2 : lower ? x + w + gap / 2 : x - gap / 2
      const ay = turn ? y - gap / 2 : y + h / 2
      fig.parts.push(`<path transform="translate(${ax} ${ay}) rotate(${rotation})" d="M-22 0H22 M7 -15L22 0L7 15" fill="none" stroke="${muted}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>`)
    }
    fig.rect(x, y, w, h, i === steps.length - 1 ? '#E2F3F0' : '#EAF2FA', 22)
    fig.text(String(i + 1).padStart(2, '0'), x + 30, y + .19 * h, w - 60, rows === 1 ? 52 : 36, { bold: true, color })
    fig.text(name, x + 30, y + .48 * h, w - 60, rows === 1 ? 41 : 35, { bold: true, lines: 2 })
    fig.text(detail, x + 30, y + .8 * h, w - 60, 29, { color: muted, lines: 2 })
  })
}

export function renderVisual(visual: Visual): Artwork {
  const title = clean(visual.title), caption = clean(visual.caption)
  if (!title) throw new Error('Enter a title for the visual.')
  const fig = new Figure()
  fig.rect(0, 0, visualWidth, visualHeight, '#FFFFFF')
  fig.rect(64, 37, 88, 8, colors[0]!, 4)
  fig.text(title, 64, 97, 1472, 52, { bold: true, lines: 2 })
  const unit = 'chart' in visual ? visual.chart.unit : undefined
  fig.text(caption, 64, 170, unit ? 985 : 1472, 28, { color: muted })
  if (unit) fig.text(unit, 1536, 170, 460, 27, { bold: true, align: 'end', color: muted })
  fig.line(64, 201, 1536, 201)

  let data: string[]
  if ('chart' in visual) {
    const { chart } = visual
    const series = cardSeries(chart)
    data = chart.points.map(({ label }, i) => clean(label) + ' — ' + series.map(s =>
      clean(s.name) + ' ' + (s.values[i] == null ? 'unavailable' : displayNumber(s.values[i]!))).join(', '))
    if (chart.chartType === 'donut') donut(fig, chart)
    else graph(fig, chart)
    const caution = chartCaution(chart, visual.sourceUnavailable)
    if (caution) {
      fig.text(caution, 64, 877, 1472, 22, { bold: true, color: muted })
      data.push(caution)
    }
  } else {
    const { steps } = visual
    if (steps.length < 2 || steps.length > 6) throw new Error('Include 2 to 6 steps.')
    if (steps.some(s => !clean(s.name))) throw new Error('Name every step.')
    data = steps.map(({ name, detail }, i) => [String(i + 1), clean(name), clean(detail)].filter(Boolean).join(' · '))
    if (visual.diagram === 'timeline') timeline(fig, steps)
    else processFlow(fig, steps)
  }

  const description = [title, caption, unit, ...data].filter(Boolean).join('. ')
  // Keep one vector layout. Give the rasterizer its final viewport before it paints text and strokes.
  const content = `<title>${xml(title)}</title><desc>${xml(description)}</desc>${fig.parts.join('')}`
  const svgAt = (width: number, height: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${visualWidth} ${visualHeight}" role="img" font-family="Arial, sans-serif">${content}</svg>`
  return {
    svg: svgAt(visualWidth, visualHeight), pngSvg: svgAt(pngWidth, pngHeight),
    title, description, warning: [...fig.warnings].join(' ')
  }
}
