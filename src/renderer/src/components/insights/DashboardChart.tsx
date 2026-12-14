import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Table2 } from 'lucide-react'
import { cardSeries, chartScale, coverageNote, displayNumber, inspectionIndex, plottedSegments, type ChartCard } from './chart-model'

const colors = ['var(--hue-blue-fg)', 'var(--hue-orange-fg)', 'var(--hue-cyan-fg)', 'var(--hue-violet-fg)',
  'var(--hue-magenta-fg)', 'var(--hue-green-fg)', 'var(--hue-brown-fg)', 'var(--hue-gray-fg)']
const dashes = ['', '7 3', '2 3', '8 3 2 3']
const unitText = (n: number | null, unit?: string) => n === null ? 'Unavailable' : [displayNumber(n), unit].filter(Boolean).join(' ')
const seriesKey = (color: string, index: number, type: string) => type === 'line' || type === 'area'
  ? <svg viewBox="0 0 24 8" width="24" height="8" aria-hidden><path d="M1 4H23" fill="none" stroke={color} strokeWidth="2.5" strokeDasharray={dashes[index]} /></svg>
  : <span aria-hidden className="inline-flex shrink-0 items-end gap-px">{Array.from({length:index+1},(_,i) => <i key={i} className="block h-2 w-0.5" style={{background:color}} />)}</span>
const swatch = (color: string) => <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: color }} />

export function DashboardChart({ chart, label = 'Chart' }: { chart: ChartCard; label?: string }) {
  const coverage = coverageNote(chart)
  const series = useMemo(() => cardSeries(chart), [chart])
  const type = chart.chartType ?? 'bar'
  const hasPoints = chart.points.length > 0
  const [index, select] = useState(0)
  const active = Math.min(index, chart.points.length - 1)
  const frame = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(520)
  const uid = useId().replaceAll(':', '').replaceAll('«','').replaceAll('»','')
  useEffect(() => {
    if (!frame.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width
      if (w && w > 0) setWidth(w)
    })
    observer.observe(frame.current)
    return () => observer.disconnect()
  }, [hasPoints])
  const chartLabel = `${label} · ${type === 'donut' ? 'composition' : type} chart`
  if (!hasPoints) return <figure aria-label={chartLabel}>
    <p className="rounded-control bg-sunken p-3 text-ui text-fg-2">No categories to display.</p>
  </figure>
  const scale = chartScale(series.flatMap(s => s.values))
  const axisWidth = Math.min(65, Math.max(24, ...scale.ticks.map(n => displayNumber(n, true).length * 6.5 + 8)))
  const w = Math.max(width, 100), h = 168, top = 8, bottom = h - 25, right = 8
  const inner = w - axisWidth - right, step = inner / chart.points.length
  const x = (i: number) => axisWidth + (i + .5) * step
  const y = (v: number) => bottom - scale.fraction(v) * (bottom - top)
  const zero = y(0)
  const labels = Math.max(1, Math.floor(inner / 74))
  const every = Math.max(1, Math.ceil(chart.points.length / labels))
  const maxBar = Math.min(40, step * .74), barWidth = maxBar / series.length
  const category = chart.points[active]!
  const selectAt = (clientX: number, svg: SVGSVGElement) => {
    const rect = svg.getBoundingClientRect()
    if (rect.width > 0) select(Math.max(0, Math.min(chart.points.length - 1, Math.floor(((clientX - rect.left) * w / rect.width - axisWidth) / step))))
  }
  const inspected = [category.label, ...series.map(s => s.name + ' ' + unitText(s.values[active] ?? null, chart.unit))].join(', ')
  const radius = 50, cx = 66, cy = 66
  const maxPart = Math.max(...chart.points.map(p => p.value ?? 0)) || 1
  const parts = chart.points.map(p => (p.value ?? 0) / maxPart)
  const totalParts = parts.reduce((sum, part) => sum + part, 0)
  const emptyMessage = !series.some(s => s.values.some(value => value !== null)) ? 'No values were reported for these categories.'
    : type === 'donut' && totalParts <= 0 ? 'A positive value is needed to show proportions.' : undefined
  const keyboard = {
    tabIndex: 0, role: 'slider', 'aria-label': `Inspect ${label.toLowerCase()} values`,
    'aria-valuemin': 1, 'aria-valuemax': chart.points.length, 'aria-valuenow': active+1, 'aria-valuetext': inspected,
    onKeyDown: (e: KeyboardEvent<SVGSVGElement>) => {
      const next = inspectionIndex(e.key, active, chart.points.length)
      if (next !== null) { e.preventDefault(); select(next) }
    }
  }
  let position = 0
  return <figure aria-label={chartLabel} className="min-w-0 space-y-3">
    {type !== 'donut' && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-fg-2">
      {series.map((s,i) => <span key={i} className="inline-flex min-w-0 items-center gap-1.5 break-all">{seriesKey(colors[i]!,i,type)}{s.name}</span>)}
      {chart.unit && <span className="ml-auto text-fg-3">{chart.unit}</span>}
    </div>}
    <div ref={frame} className="min-w-0">
      {emptyMessage ? <p className="rounded-control bg-sunken p-3 text-ui text-fg-2">{emptyMessage}</p> : type === 'donut' ? <div className="flex flex-wrap items-center justify-center gap-4">
        <svg {...keyboard} viewBox="0 0 132 132" width="145" height="145" className="rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus">
          {parts.map((part,i) => {
            const percent = totalParts ? part / totalParts * 100 : 0, offset = position
            position += percent
            return percent > 0 && <circle key={i} cx={cx} cy={cy} r={radius} fill="none" pathLength={100}
              stroke={colors[i]} strokeWidth={i === active ? 16 : 12} strokeDasharray={`${percent} ${100 - percent}`}
              strokeDashoffset={-offset} transform={`rotate(-90 ${cx} ${cy})`} onPointerMove={() => select(i)} onClick={() => select(i)} />
          })}
          <text x={cx} y={cy + 6} textAnchor="middle" fontSize={20} fontWeight={650} fill="var(--c-fg)">{(parts[active]! / totalParts * 100).toLocaleString(undefined, {maximumFractionDigits:1})}%</text>
        </svg>
        <div className="min-w-32 flex-1 space-y-1">{chart.points.map((p,i) => <button type="button" key={i} aria-pressed={i === active}
          onClick={() => select(i)} className={'flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[12px] '+(i === active ? 'bg-active' : 'hover:bg-hover')}>
          {swatch(colors[i]!)}<span className="min-w-0 flex-1 truncate">{p.label}</span><span className="tabular-nums">{displayNumber(p.value!)}</span>
        </button>)}</div>
      </div> : <svg {...keyboard} viewBox={`0 0 ${w} ${h}`} width="100%" height={h} className="block touch-pan-y rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-focus"
        onPointerMove={e => selectAt(e.clientX, e.currentTarget)} onClick={e => selectAt(e.clientX, e.currentTarget)}>
        <defs>{series.map((_s,i) => <linearGradient key={i} id={uid+'fill'+i} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={colors[i]} stopOpacity=".27" /><stop offset="100%" stopColor={colors[i]} stopOpacity=".045" />
        </linearGradient>)}</defs>
        {scale.ticks.map(v => <g key={v}><line x1={axisWidth} x2={w-right} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--c-line-strong)' : 'var(--c-line)'} strokeDasharray={v === 0 ? undefined : '3 4'} />
          <text x={axisWidth-6} y={y(v)+3} textAnchor="end" fill="var(--c-fg-2)" fontSize={10}>{displayNumber(v, true)}</text></g>)}
        <rect x={Math.max(axisWidth, x(active) - Math.min(step,42)/2)} y={top} width={Math.min(step,42)} height={bottom-top}
          fill="var(--c-hover)" rx={4} />
        {series.map((s, si) => type === 'bar' ? <g key={si}>
          {s.values.map((value, i) => value === null ? null : <rect key={i} x={x(i) - maxBar / 2 + si * barWidth}
            y={Math.min(zero,y(value))} width={Math.max(.5,barWidth * .88)} height={Math.abs(zero - y(value))}
            rx={Math.min(2,barWidth / 3,Math.abs(zero - y(value))/3)} fill={colors[si]} />)}
        </g> : <g key={si}>{plottedSegments(s.values,x,y).map((segment, run) => {
          const path = segment.map((p,i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ')
          return <g key={run}>
            {type === 'area' && <path d={`${path} L${segment.at(-1)!.x} ${zero} L${segment[0]!.x} ${zero} Z`} fill={`url(#${uid}fill${si})`} />}
            <path d={path} fill="none" stroke={colors[si]} strokeWidth={2.25} strokeDasharray={dashes[si]} strokeLinejoin="round" />
            {segment.length === 1 && <circle cx={segment[0]!.x} cy={segment[0]!.y} r={2.5} fill={colors[si]} />}
          </g>
        })}
          {s.values[active] != null && <circle cx={x(active)} cy={y(s.values[active]!)} r={3.5} fill={colors[si]} stroke="var(--c-pane)" strokeWidth={1.5} />}
        </g>)}
        {chart.points.map((p,i) => i % every === 0 && <text key={i} x={Math.min(w-32,Math.max(32,x(i)))} y={h-4} textAnchor="middle" fill="var(--c-fg-2)" fontSize={10}>
          {p.label.length > 11 ? p.label.slice(0,10)+'…' : p.label}
        </text>)}
      </svg>}
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control bg-sunken px-2.5 py-1.5 text-[12px]">
      <div className="flex min-w-0 max-w-full items-center gap-1">
        <button type="button" disabled={active === 0} aria-label="Previous chart value" className="inline-grid size-7 place-items-center rounded disabled:opacity-30 hover:bg-hover" onClick={() => select(active-1)}><ChevronLeft size={13} /></button>
        <strong className="break-words">{category.label}</strong>
        <button type="button" disabled={active === chart.points.length-1} aria-label="Next chart value" className="inline-grid size-7 place-items-center rounded disabled:opacity-30 hover:bg-hover" onClick={() => select(active+1)}><ChevronRight size={13} /></button>
      </div>
      {series.map((s,i) => <span key={i} className="inline-flex flex-wrap items-center gap-1.5 text-fg-2">{swatch(colors[i]!)}
        {series.length > 1 ? s.name+' ' : ''}<span className="font-medium tabular-nums text-fg">{unitText(s.values[active] ?? null, chart.unit)}</span></span>)}
    </div>
    {coverage && <p className="break-words text-[13px] text-warn-fg">{coverage}</p>}
    {chart.importInfo && <p className="break-words text-[12px] text-fg-2">{chart.importInfo.source} · {chart.importInfo.matchedRows.toLocaleString()} of {chart.importInfo.inputRows.toLocaleString()} rows · {chart.importInfo.aggregation} by {chart.importInfo.category}{chart.importInfo.filter ? ' · '+chart.importInfo.filter : ''}</p>}
    <details className="text-[11.5px] text-fg-2">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded hover:text-fg"><Table2 size={13} />Chart values<ChevronDown size={12} /></summary>
      <div className="mt-2 max-h-48 overflow-auto"><table className="w-full text-left tabular-nums">
        <thead><tr><th scope="col" className="py-1">Category</th>{series.map((s,i) => <th key={i} scope="col" className="px-2 text-right">{s.name}{chart.unit && ` (${chart.unit})`}</th>)}</tr></thead>
        <tbody>{chart.points.map((p,i) => <tr key={i} className="border-t border-line-soft"><th scope="row" className="py-1 font-normal">{p.label}</th>
          {series.map((s,j) => <td className="px-2 text-right" key={j}>{s.values[i] == null ? 'Unavailable' : displayNumber(s.values[i]!)}</td>)}</tr>)}</tbody>
      </table></div>
    </details>
  </figure>
}
