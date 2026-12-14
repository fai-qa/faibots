import { useState } from 'react'
import { LIVE_CARDS, type CardFields, type DashboardCard, type DashboardContent } from '@shared/dashboard'
import { ChartComposer } from './ChartComposer'
import { draftChart, readChart, sameChartData } from './chart-editor'
import { errorMessage, invoke } from '../../lib/bridge'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, Select, TextArea, TextInput } from '../ui/Field'

export function DashboardEditor({ card, template, onClose, onSaved }: { card?: DashboardCard; template?: CardFields; onClose: () => void; onSaved: () => void }) {
  const content = (card ?? template)?.content
  const [kind, setKind] = useState<DashboardContent['kind']>(content?.kind ?? 'note')
  const [feed, setFeed] = useState<keyof typeof LIVE_CARDS>(content?.kind === 'live' ? content.feed : 'attention')
  const [title, setTitle] = useState((card ?? template)?.title ?? '')
  const [text, setText] = useState(content?.kind === 'note' ? content.text : '')
  const [value, setValue] = useState(content?.kind === 'number' ? String(content.value) : '')
  const [unit, setUnit] = useState(content?.kind === 'number' || content?.kind === 'chart' ? content.unit ?? '' : '')
  const [chart, setChart] = useState(() => draftChart(content?.kind === 'chart' ? content : undefined))
  const [comparisonLabel, setComparisonLabel] = useState(content?.kind === 'number' ? content.comparison?.label ?? '' : '')
  const [baseline, setBaseline] = useState(content?.kind === 'number' && content.comparison ? String(content.comparison.value) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const original = content?.kind === 'chart' && content.importInfo ? content : undefined
  const receipt = original && kind === 'chart' && sameChartData(original, chart) ? original.importInfo : undefined

  async function save() {
    if (busy) return
    setError(''); setBusy(true)
    try {
      let content: CardFields['content']
      if (kind === 'live') content = { kind, feed }
      else if (kind === 'note') content = { kind, text: text.trim() }
      else if (kind === 'number') {
        if (!value.trim() || !Number.isFinite(Number(value))) throw new Error('Enter a finite numeric value.')
        content = { kind, value: Number(value), unit }
        if (baseline.trim() || comparisonLabel.trim()) {
          if (!baseline.trim() || !comparisonLabel.trim() || !Number.isFinite(Number(baseline))) throw new Error('A comparison needs a label and a numeric value.')
          content.comparison = { label: comparisonLabel.trim(), value: Number(baseline) }
        }
      } else content = { ...readChart(chart, unit), ...(receipt && { importInfo: receipt }) }
      const fields = { title: title.trim() || (kind === 'live' ? LIVE_CARDS[feed] : ''), content }
      if (card) await invoke('dashboard:edit', { id: card.id, fields })
      else await invoke('dashboard:add', fields)
      onSaved()
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <Dialog width={kind === 'chart' ? 680 : 520} title={card ? 'Edit dashboard card' : 'Add a dashboard card'} description={template ? 'This template contains fictional example data. Replace the values or save it as a sample.' : undefined} onClose={() => { if (!busy) onClose() }} footer={<>
    <Button size="sm" disabled={busy} onClick={onClose}>Cancel</Button>
    <Button size="sm" type="submit" form="dashboard-add-card" variant="primary" disabled={busy}>Save card</Button>
  </>}>
    <form id="dashboard-add-card" className="space-y-4" onSubmit={e => { e.preventDefault(); void save() }}>
      <Field label="Card type"><Select value={kind} onChange={e => setKind(e.target.value as DashboardContent['kind'])}>
        <option value="note">Note</option><option value="number">Number</option><option value="chart">Chart</option><option value="live">Live workspace data</option>
      </Select></Field>
      {kind === 'live' && <Field label="Data source"><Select value={feed} onChange={e => setFeed(e.target.value as keyof typeof LIVE_CARDS)}>
        {Object.entries(LIVE_CARDS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</Select></Field>}
      <Field label="Title"><TextInput maxLength={100} required={kind !== 'live'} value={title}
        placeholder={kind === 'live' ? LIVE_CARDS[feed] : 'Card title'} onChange={e => setTitle(e.target.value)} /></Field>
      {kind === 'note' && <Field label="Note text"><TextArea rows={5} required maxLength={4000} value={text} onChange={e => setText(e.target.value)} /></Field>}
      {kind === 'number' && <Field label="Value"><TextInput required type="number" step="any" value={value} onChange={e => setValue(e.target.value)} /></Field>}
      {kind === 'number' && <div className="grid grid-cols-2 gap-2">
        <Field label="Comparison label (optional)"><TextInput value={comparisonLabel} maxLength={64} placeholder="Target or previous period" onChange={e => setComparisonLabel(e.target.value)} /></Field>
        <Field label="Comparison value"><TextInput value={baseline} type="number" step="any" onChange={e => setBaseline(e.target.value)} /></Field>
      </div>}
      {kind === 'chart' && <ChartComposer draft={chart} change={setChart} unit={unit} />}
      {original && <p role="status" className="text-[13px] text-fg-2">{receipt
        ? 'The original CSV source details will stay with this chart.'
        : 'Saving these edits replaces the imported data and removes the CSV source details.'}</p>}
      {(kind === 'chart' || kind === 'number') && <Field label="Unit (optional)"><TextInput maxLength={32} value={unit} onChange={e => setUnit(e.target.value)} /></Field>}
      {error && <p role="alert" className="text-[13px] text-danger-fg">{error}</p>}
    </form>
  </Dialog>
}
