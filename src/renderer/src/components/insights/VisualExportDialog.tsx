import { useMemo, useState } from 'react'
import { ClipboardPaste, Download, FileText, Image, Maximize2, Minimize2, Plus, Presentation, X } from 'lucide-react'
import { visualModes, type VisualStart } from '../../lib/output-options'
import type { ChartCard } from './chart-model'
import { Button, IconButton } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, TextArea, TextInput } from '../ui/Field'
import { ChartComposer } from './ChartComposer'
import { draftChart, readChart, sameChartData } from './chart-editor'
import { coverageNote } from './chart-model'
import type { DashboardCard } from '@shared/dashboard'
import { checkDraftCharts } from './reviewed-charts'
import { chartFromTable, type VisualFormat } from './visual-data'
import { downloadVisual, imageSource } from './visual-download'
import { renderVisual, type Artwork, type DiagramStep, type DiagramStyle } from './visual-svg'

export interface ChartSource { title: string; chart: ChartCard; link?: Pick<DashboardCard, 'id' | 'updatedAt' | 'linkedSource'> }
const chartExample: ChartSource = {
  title: 'Orders by region',
  chart: { kind: 'chart', seriesName: 'Orders', points: [
    { label: 'North', value: 780 }, { label: 'Central', value: 1240 },
    { label: 'East', value: 965 }, { label: 'South', value: 550 }
  ] }
}
const diagramExample = {
  title: 'New customer onboarding',
  steps: [
    { name: 'Kickoff', detail: 'Agree on goals and a launch date' },
    { name: 'Setup', detail: 'Connect the team and import data' },
    { name: 'Go live', detail: 'Review results with the customer' }
  ]
}
const formats = [
  { format: 'png', name: 'PNG', icon: Image }, { format: 'svg', name: 'SVG', icon: Download },
  { format: 'docx', name: 'Word', icon: FileText }, { format: 'pptx', name: 'PowerPoint', icon: Presentation }
] as const
const modeClass = (active: boolean) => 'inline-flex items-center justify-center gap-1.5 rounded-control border px-2 py-1.5 text-[12.5px] font-medium ' +
  (active ? 'border-focus bg-accent/10 text-accent-fg' : 'border-line text-fg-2 hover:bg-hover')

function DiagramEditor({ style, steps, change }: {
  style: DiagramStyle; steps: DiagramStep[]; change: (steps: DiagramStep[]) => void
}) {
  const update = (index: number, fields: Partial<DiagramStep>) => change(steps.map((step, i) => index === i ? { ...step, ...fields } : step))
  return <fieldset className="min-w-0 space-y-2">
    <legend className="text-[12.5px] font-medium text-fg-2">{style === 'timeline' ? 'Milestones' : 'Steps'}</legend>
    {steps.map((step, i) => <div key={i} className="flex items-center gap-2 rounded-control border border-line bg-pane p-2">
      <span className="w-5 text-center text-[12px] font-semibold tabular-nums text-fg-2">{i + 1}</span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <TextInput aria-label={`Step ${i + 1} name`} maxLength={56} value={step.name}
          placeholder={style === 'timeline' ? 'Date or milestone' : 'Step name'} onChange={e => update(i, { name: e.target.value })} />
        <TextInput aria-label={`Step ${i + 1} detail`} maxLength={100} value={step.detail}
          placeholder="Detail (optional)" onChange={e => update(i, { detail: e.target.value })} />
      </div>
      <IconButton size="sm" icon={X} label={`Remove step ${i + 1}`} disabled={steps.length === 2}
        onClick={() => change(steps.filter((_, j) => j !== i))} />
    </div>)}
    <Button size="sm" icon={Plus} disabled={steps.length === 6} onClick={() => change([...steps, { name: '', detail: '' }])}>
      {style === 'timeline' ? 'Add milestone' : 'Add step'}
    </Button>
  </fieldset>
}

export function VisualExportDialog({ source, start, onClose }: { source?: ChartSource; start?: VisualStart; onClose: () => void }) {
  const initial = source ?? chartExample
  const [mode, setMode] = useState<'chart' | DiagramStyle>(start?.mode ?? 'chart')
  const [draft, setDraft] = useState(() => start?.mode === 'chart'
    ? draftChart({ ...initial.chart, chartType: start.style }) : draftChart(initial.chart))
  const [unit, setUnit] = useState(initial.chart.unit ?? '')
  const [chartTitle, setChartTitle] = useState(initial.title)
  const [chartNote, setChartNote] = useState('')
  const [diagramTitle, setDiagramTitle] = useState(diagramExample.title)
  const [diagramNote, setDiagramNote] = useState('')
  const [steps, setSteps] = useState(diagramExample.steps)
  const [paste, setPaste] = useState<string>()
  const [pasteError, setPasteError] = useState('')
  const [large, setLarge] = useState(false)
  const [busy, setBusy] = useState<VisualFormat>()
  const [feedback, setFeedback] = useState<{ art: Artwork; notice?: string; error?: string }>()
  const isChart = mode === 'chart'
  const title = isChart ? chartTitle : diagramTitle
  const unchanged = isChart && source && sameChartData(source.chart, draft)
  const coverage = unchanged ? coverageNote(source.chart) : ''
  const caption = isChart ? chartNote : diagramNote
  const preview = useMemo(() => {
    try {
      const art = mode === 'chart'
        ? renderVisual({ title, caption, chart: { ...readChart(draft, unit), importInfo: unchanged ? source.chart.importInfo : undefined },
          sourceUnavailable: unchanged && !!source.link?.linkedSource?.error })
        : renderVisual({ title, caption, diagram: mode, steps })
      return { art, url: imageSource(art) }
    } catch (err) { return { issue: err instanceof Error ? err.message : 'Check the data.' } }
  }, [mode, title, caption, draft, unit, steps, source, unchanged])
  const pasting = isChart && paste !== undefined
  // Download completion can arrive after an edit. Show it only for the exact preview that started it.
  const current = feedback?.art === preview.art && !pasting ? feedback : undefined
  function applyTable() {
    try {
      setDraft(chartFromTable(paste ?? '', draft.style))
      setPaste(undefined)
      setPasteError('')
    } catch (err) { setPasteError(err instanceof Error ? err.message : 'Check the table.') }
  }
  async function save(format: VisualFormat) {
    const { art } = preview
    if (!art || busy || pasting) return
    setFeedback(undefined)
    setBusy(format)
    try {
      if (unchanged && source.link) await checkDraftCharts([source.link])
      const file = await downloadVisual(art, format)
      setFeedback({ art, notice: 'Download requested for ' + file })
    } catch (err) {
      setFeedback({ art, error: 'Couldn’t export this file. ' + (err instanceof Error ? err.message : 'Try again.') })
    } finally { setBusy(undefined) }
  }

  return <Dialog title="Charts & diagrams" width={1216} onClose={onClose}
    description="Export a copy on this computer. Closing the editor discards changes and leaves your dashboard untouched."
    footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">
      <span className="mr-auto min-w-0 flex-1 break-words text-[12.5px] text-fg-2" role="status">
        {busy ? 'Preparing file…' : pasting ? 'Replace chart data or cancel paste to export.' : current?.notice || 'Export as'}
      </span>
      {formats.map(({ format, name, icon }) => <Button key={format} icon={icon} size="sm" disabled={!!busy || !preview.art || pasting}
        aria-label={`Export ${name}`} variant={format === 'png' ? 'primary' : 'secondary'} onClick={() => void save(format)}>{name}</Button>)}
    </div>}>
    <div className={large ? '' : 'grid items-start gap-5 min-[820px]:grid-cols-[minmax(320px,34%)_minmax(0,1fr)]'}>
      {!large && <div className="min-w-0 space-y-3">
        <div role="group" aria-label="Visual type" className="grid grid-cols-3 gap-1.5">
          {visualModes
            .map(([key, label, Icon]) => <button key={key} type="button" aria-pressed={mode === key} className={modeClass(mode === key)}
              onClick={() => setMode(key)}><Icon size={14} aria-hidden />{label}</button>)}
        </div>
        <div className={isChart ? 'grid grid-cols-[minmax(0,1fr)_104px] gap-2' : ''}>
          <Field label="Visual title"><TextInput value={title} maxLength={100}
            onChange={e => (isChart ? setChartTitle : setDiagramTitle)(e.target.value)} /></Field>
          {isChart && <Field label="Unit"><TextInput value={unit} maxLength={32} placeholder="Optional" onChange={e => setUnit(e.target.value)} /></Field>}
        </div>
        <Field label="Subtitle (optional)"><TextInput value={caption} maxLength={120} placeholder="Key takeaway, date or source"
          onChange={e => (isChart ? setChartNote : setDiagramNote)(e.target.value)} /></Field>
        {isChart ? <>
          {paste !== undefined ? <div className="space-y-2 rounded-control border border-line bg-sunken p-3">
            <Field label="Paste a table" hint="Include headers. Put labels first, followed by up to four numeric columns. Use tabs or commas." error={pasteError}>
              <TextArea mono rows={5} value={paste} placeholder={'Region,Orders\nNorth,780\nSouth,550'}
                onChange={e => { setPaste(e.target.value); setPasteError('') }} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" disabled={!paste.trim()} onClick={applyTable}>Replace chart data</Button>
              <Button size="sm" onClick={() => { setPaste(undefined); setPasteError('') }}>Cancel paste</Button>
            </div>
          </div> : <Button size="sm" icon={ClipboardPaste} onClick={() => setPaste('')}>Paste table</Button>}
          <ChartComposer draft={draft} change={setDraft} unit={unit} livePreview />
        </> : <DiagramEditor style={mode} steps={steps} change={setSteps} />}
      </div>}
      <div className="min-w-0 space-y-3 min-[820px]:sticky min-[820px]:top-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium text-fg-2">Export preview</h3>
          <Button size="sm" variant="ghost" disabled={!preview.art || pasting} icon={large ? Minimize2 : Maximize2}
            aria-expanded={large} onClick={() => setLarge(!large)}>{large ? 'Back to editor' : 'Enlarge'}</Button>
        </div>
        {preview.art ? <img className="mx-auto block aspect-video w-full rounded-control border border-line-strong bg-white"
          style={large ? { maxWidth: 'calc((86vh - 215px) * 16 / 9)' } : undefined}
          alt={preview.art.description} src={preview.url} />
        : <div className="grid aspect-video place-items-center rounded-control border border-dashed border-line-strong bg-sunken p-5 text-center text-ui text-fg-2"
          role="status">{preview.issue}</div>}
        {preview.art?.warning && <p role="status" className="text-[12.5px] text-warn-fg">{preview.art.warning}</p>}
        {current?.error && <p role="alert" className="break-words text-[12.5px] text-danger-fg">{current.error}</p>}
        {!large && <div className="space-y-1 text-[12.5px] leading-relaxed text-fg-2">
          <p>PNG at 3200 × 1800 pixels or scalable SVG. Word and PowerPoint include the visual as a picture.</p>
          <p>{isChart && source ? 'The figures are a snapshot from when you opened this editor.' : 'Replace the example with your own details.'} SVG and Office include the full data in accessible text.</p>
          {unchanged && source.link?.linkedSource?.error && <p role="status" className="text-warn-fg">Refresh failed. The chart uses the last saved values.</p>}
          {coverage && <p role="status" className="break-words text-warn-fg">{coverage}</p>}
          {isChart && source?.chart.importInfo && !unchanged && <p role="status" className="text-warn-fg">This edited copy no longer uses the original CSV source details.</p>}
        </div>}
      </div>
    </div>
  </Dialog>
}
