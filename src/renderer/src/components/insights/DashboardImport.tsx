import { useMemo, useRef, useState } from 'react'
import type { DashboardCard } from '@shared/dashboard'
import weeklyDeliveries from '../../../../../docs/client-kit/weekly-deliveries.csv?raw'
import { errorMessage, invoke } from '../../lib/bridge'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, Select, TextArea, TextInput } from '../ui/Field'
import { coverageNote } from './chart-model'
import {
  aggregationLabels, CSV_BYTES, filterLabels, importProvenance, initialMapping, MAX_FILTERS, MAX_VALUES, parseCsv, transformCsv,
  type Aggregation, type CsvTable, type DecimalMark, type ImportFilter, type ImportMapping
} from './dashboard-import'

interface DashboardImportProps {
  onClose: () => void
  onPublished?: (card: DashboardCard) => void
}
const headClass = 'px-3 py-2 text-left font-medium text-fg-2'
const numberClass = 'px-3 py-1.5 text-right tabular-nums'
const showNumber = (value: number | null) => value === null ? '—' : String(value)

export function DashboardImport({ onClose, onPublished }: DashboardImportProps) {
  const [source, setSource] = useState('')
  const [filename, setFilename] = useState('')
  const [fileToken, setFileToken] = useState<string>()
  const [sample, setSample] = useState(false)
  const [table, setTable] = useState<CsvTable | null>(null)
  const [mapping, setMapping] = useState<ImportMapping | null>(null)
  const [title, setTitle] = useState('')
  const [unit, setUnit] = useState('')
  const [decimalMark, setDecimalMark] = useState<DecimalMark>('point')
  const [includeFilterValues, setIncludeFilterValues] = useState(true)
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const readingId = useRef(0)
  const saving = useRef(false)
  const filterKeys = useRef<number[]>([])
  const nextFilterKey = useRef(0)

  const preview = useMemo(() => {
    if (!table || !mapping) return {}
    try { return { data: transformCsv(table, mapping) } }
    catch (err) { return { issue: errorMessage(err) } }
  }, [table, mapping])

  function openSource(text: string, file = '', useSample = false, reuseDetails = false) {
    setError('')
    try {
      const parsed = parseCsv(text)
      const defaults = initialMapping(parsed, decimalMark)
      if (useSample) defaults.filters = [{ column: parsed.headers.indexOf('Market'), operation: 'equal', value: 'Doha' }]
      setMapping(defaults)
      setTable(parsed)
      filterKeys.current = defaults.filters.map(() => ++nextFilterKey.current)
      if (!reuseDetails) setUnit('')
      if (!reuseDetails || !title.trim()) setTitle(useSample ? 'Sample weekly deliveries'
        : (file.replace(/\.csv$/i, '') || 'Values by ' + parsed.headers[defaults.category]).slice(0, 100))
    } catch (err) { setError(errorMessage(err)) }
  }

  function loadSample() {
    readingId.current++
    setFileToken(undefined)
    setReading(false)
    setSample(true)
    setSource(weeklyDeliveries)
    setFilename('weekly-deliveries.csv')
    openSource(weeklyDeliveries, 'weekly-deliveries.csv', true)
  }

  async function readFile(file: File) {
    const id = ++readingId.current
    setFileToken(undefined)
    setSample(false)
    setError('')
    setSource('')
    setFilename(file.name)
    setReading(true)
    try {
      if (file.size > CSV_BYTES) throw new Error('Choose a CSV file of 1 MiB or less.')
      const bytes = await file.arrayBuffer()
      if (id !== readingId.current) return
      let text: string
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch { throw new Error('Save the file as a UTF-8 CSV and choose it again.') }
      setSource(text)
      openSource(text, file.name)
    } catch (err) { if (id === readingId.current) setError(errorMessage(err)) }
    finally { if (id === readingId.current) setReading(false) }
  }

  async function chooseLinkedFile() {
    const id = ++readingId.current
    setError('')
    setReading(true)
    try {
      const file = await invoke('dashboard:choose-csv', undefined)
      if (!file || id !== readingId.current) return
      setFileToken(file.token)
      setFilename(file.filename)
      setSample(false)
      setSource(file.text)
      openSource(file.text, file.filename)
    } catch (err) {
      if (id === readingId.current) setError(errorMessage(err))
    } finally {
      if (id === readingId.current) setReading(false)
    }
  }
  function update(patch: Partial<ImportMapping>) {
    setError('')
    setMapping(prev => prev ? { ...prev, ...patch } : null)
  }
  function editFilter(index: number, patch: Partial<ImportFilter>) {
    if (mapping) update({ filters: mapping.filters.map((f, i) => i === index ? { ...f, ...patch } : f) })
  }
  function close() {
    if (saving.current) return
    readingId.current++
    onClose()
  }
  async function publish() {
    if (!table || !mapping || !preview.data || !title.trim() || saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    let saved: DashboardCard
    try {
      if (fileToken) {
        saved = await invoke('dashboard:add-linked', {
          token: fileToken, title: title.trim(), mapping, includeFilterValues,
          ...(unit.trim() && { unit: unit.trim() })
        })
      } else {
        const content = { ...preview.data.chart, ...(unit.trim() ? { unit: unit.trim() } : {}),
          importInfo: importProvenance(table, mapping, preview.data, sourceLabel, includeFilterValues) }
        saved = await invoke('dashboard:add', { title: title.trim(), content })
      }
    } catch (err) {
      saving.current = false
      setBusy(false)
      setError(errorMessage(err))
      return
    }
    onPublished?.(saved)
    onClose()
  }
  const columnOptions = table?.headers.map((name, i) => <option key={i} value={i}>{name}</option>)
  const sourceLabel = sample ? 'Sample data · ' + filename : filename
  const provenance = table && mapping && preview.data ? importProvenance(table, mapping, preview.data, sourceLabel, includeFilterValues) : undefined
  const coverage = preview.data && coverageNote({ ...preview.data.chart, importInfo: provenance })
  const totals = preview.data
  const planned = totals?.totals[totals.names.indexOf('Planned')]
  const delivered = totals?.totals[totals.names.indexOf('Delivered')]
  const attainment = sample && mapping?.aggregation === 'sum' && planned != null && planned > 0 && delivered != null
    ? new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(delivered / planned) : undefined
  const numberFormat = <Field label="Source number format"><Select value={decimalMark} disabled={busy || reading} onChange={e => {
    const mark = e.target.value as DecimalMark
    setDecimalMark(mark)
    if (mapping && table) update({ decimalMark: mark, values: mapping.values.length ? mapping.values : initialMapping(table, mark).values.filter(i => i !== mapping.category) })
  }}><option value="point">1,234.56 · decimal point</option><option value="comma">1.234,56 · decimal comma</option></Select></Field>

  return <Dialog title="Import CSV" width={760} description="Create a dashboard chart from a local file or pasted data." onClose={close}
    footer={<>
      <Button size="sm" onClick={close} disabled={busy}>Cancel</Button>
      {table ? <Button size="sm" variant="primary" disabled={busy || !preview.data || !title.trim()} onClick={() => void publish()}>
        {busy ? 'Publishing…' : 'Publish to dashboard'}
      </Button> : <Button size="sm" variant="primary" disabled={reading || !source.trim()} onClick={() => openSource(source, filename, sample, true)}>Preview CSV</Button>}
    </>}>
    {table && mapping ? <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-words text-sm text-fg-2">{sourceLabel || 'Pasted CSV'} · {table.rows.length.toLocaleString()} data rows · {table.headers.length} columns</p>
        <Button size="sm" disabled={busy} onClick={() => {
          if (fileToken) {
            setFileToken(undefined)
            setFilename('')
            setSource('')
            setTitle('')
            setUnit('')
          }
          setTable(null)
          setMapping(null)
          setError('')
        }}>{fileToken ? 'Change file' : 'Edit CSV'}</Button>
      </div>
      <details className="text-sm text-fg-2">
        <summary className="cursor-pointer font-medium">Preview source rows</summary>
        <div className="mt-2 max-h-48 overflow-auto rounded-control border border-line-soft">
          <table className="w-full text-xs">
            <caption className="px-3 py-1.5 text-left text-fg-3">First {Math.min(5, table.rows.length)} source rows before filters</caption>
            <thead className="bg-pane"><tr>{table.headers.map(name => <th key={name} scope="col" className={headClass}>{name}</th>)}</tr></thead>
            <tbody>{table.rows.slice(0, 5).map(row => <tr key={row.line} className="border-t border-line-soft">
              {row.cells.map((cell, i) => <td key={i} className="max-w-64 truncate px-3 py-1.5" title={cell}>{cell || '—'}</td>)}
            </tr>)}</tbody>
          </table>
        </div>
      </details>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Chart title"><TextInput value={title} maxLength={100} disabled={busy} onChange={e => setTitle(e.target.value)} /></Field>
        <Field label="Unit (optional)"><TextInput value={unit} maxLength={32} disabled={busy} onChange={e => setUnit(e.target.value)} placeholder="e.g. deliveries" /></Field>
        <Field label="Category column"><Select value={mapping.category} disabled={busy} onChange={e => {
          const category = Number(e.target.value)
          update({ category, values: mapping.values.filter(i => i !== category) })
        }}>{columnOptions}</Select></Field>
        <Field label="Aggregate repeated categories"><Select value={mapping.aggregation} disabled={busy} onChange={e => update({ aggregation: e.target.value as Aggregation })}>
          {Object.entries(aggregationLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Select></Field>
        {numberFormat}
      </div>
      <fieldset disabled={busy} className="space-y-2">
        <legend className="text-sm font-medium text-fg">Value columns</legend>
        <div className="flex max-h-32 flex-wrap gap-x-4 gap-y-2 overflow-y-auto">
          {table.headers.map((name, i) => i !== mapping.category && <label key={i} className="inline-flex items-center gap-2 break-all text-sm text-fg-2">
            <input type="checkbox" checked={mapping.values.includes(i)} disabled={!mapping.values.includes(i) && mapping.values.length >= MAX_VALUES}
              onChange={e => update({ values: e.target.checked ? [...mapping.values, i] : mapping.values.filter(v => v !== i) })} />
            {name}
          </label>)}
        </div>
        <p className="text-xs text-fg-3">Choose up to four numeric columns. Blank values stay missing. A zero counts in every calculation.</p>
      </fieldset>
      <section aria-label="Row filters" className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-fg">Row filters</h3>
          <Button size="sm" disabled={busy || mapping.filters.length >= MAX_FILTERS} onClick={() => {
            filterKeys.current.push(++nextFilterKey.current)
            update({ filters: [...mapping.filters, { column: mapping.category, operation: 'equal', value: '' }] })
          }}>Add filter</Button>
        </div>
        {mapping.filters.length > 0 && <p className="text-xs text-fg-3">Rows must match every filter. Text filters ignore case and surrounding spaces. Numeric limits exclude blank cells.</p>}
        {mapping.filters.map((filter, i) => <div key={filterKeys.current[i]} className="flex flex-wrap items-center gap-2">
          <Select aria-label={'Filter ' + (i + 1) + ' column'} value={filter.column} disabled={busy} className="max-w-44" onChange={e => editFilter(i, { column: Number(e.target.value) })}>{columnOptions}</Select>
          <Select aria-label={'Filter ' + (i + 1) + ' condition'} value={filter.operation} disabled={busy} onChange={e => editFilter(i, { operation: e.target.value as ImportFilter['operation'] })}>
            {Object.entries(filterLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
          {filter.operation !== 'present' && filter.operation !== 'empty' && <TextInput aria-label={'Filter ' + (i + 1) + ' value'} className="max-w-44" value={filter.value} disabled={busy} placeholder="Match value" onChange={e => editFilter(i, { value: e.target.value })} />}
          <Button size="sm" disabled={busy} aria-label={'Remove filter ' + (i + 1)} onClick={() => {
            filterKeys.current.splice(i, 1)
            update({ filters: mapping.filters.filter((_, at) => at !== i) })
          }}>Remove</Button>
        </div>)}
      </section>
      {preview.data && <section aria-label="Import preview" className="space-y-2">
        <h3 className="text-sm font-medium text-fg">Chart preview</h3>
        <p aria-live="polite" className="text-xs text-fg-3">{preview.data.matched.toLocaleString()} of {table.rows.length.toLocaleString()} rows · {preview.data.grouped.length} categories · {preview.data.missing} missing values</p>
        {coverage && <p role="status" className="break-words text-sm text-warn-fg">{coverage} This note stays with the chart and reports.</p>}
        {attainment && <p className="text-sm text-fg">Delivery attainment: <strong>{attainment}</strong> · {delivered} delivered of {planned} planned</p>}
        <div className="max-h-64 overflow-auto rounded-control border border-line-soft">
          <table className="w-full text-sm text-fg">
            <caption className="sr-only">Aggregated chart data</caption>
            <thead className="bg-pane"><tr><th scope="col" className={headClass}>{table.headers[mapping.category]}</th>
              {preview.data.names.map(name => <th key={name} scope="col" className={numberClass}>{name}</th>)}
            </tr></thead>
            <tbody>{preview.data.grouped.map(row => <tr key={row.label} className="border-t border-line-soft">
              <th scope="row" className={headClass}>{row.label}</th>{row.values.map((value, i) => <td key={i} className={numberClass}>{showNumber(value)}</td>)}
            </tr>)}</tbody>
            <tfoot className="border-t border-line-strong bg-pane"><tr>
              <th scope="row" className={headClass}>{aggregationLabels[mapping.aggregation]} across filtered rows</th>
              {preview.data.totals.map((value, i) => <td key={i} className={numberClass}>{showNumber(value)}</td>)}
            </tr></tfoot>
          </table>
        </div>
        {provenance && <div className="text-xs text-fg-3"><p className="font-medium">Source details included in the chart and reports</p>
          <p className="mt-1 break-words">{[provenance.source, provenance.matchedRows + ' of ' + provenance.inputRows + ' rows', provenance.aggregation + ' by ' + provenance.category, provenance.filter].filter(Boolean).join(' · ')}</p>
          {mapping.filters.length > 0 && <label className="mt-2 inline-flex items-center gap-2 text-fg-2">
            <input type="checkbox" checked={includeFilterValues} disabled={busy} onChange={e => setIncludeFilterValues(e.target.checked)} />
            Include filter columns and values in saved source details
          </label>}
        </div>}
        <p className="text-xs text-fg-3">{fileToken
          ? 'This chart rereads the file once a minute while the dashboard is visible, or when you click Refresh. Published reports keep their saved values.'
          : 'Publishing saves the chart and its source details. Source rows stay in this dialog.'}</p>
      </section>}
      {preview.issue && <p role="status" className="text-sm text-danger-fg">{preview.issue}</p>}
    </div> : <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-soft p-3">
        <div><h3 className="text-sm font-medium text-fg">Weekly deliveries sample</h3>
          <p className="text-xs text-fg-3">Try eight fictional delivery records. The preview starts with Doha selected.</p></div>
        <Button size="sm" onClick={loadSample}>Load sample data</Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line-soft p-3">
        <div className="min-w-0 flex-1"><h3 className="text-sm font-medium text-fg">Linked CSV</h3>
          <p className="text-xs text-fg-3">Reread a local file once a minute while the dashboard is visible. You can also refresh it manually.</p></div>
        <Button size="sm" disabled={reading} onClick={() => void chooseLinkedFile()}>Link a CSV file</Button>
      </div>
      <Field label="Choose CSV file" hint="For a one-time snapshot. UTF-8 CSV with a header, up to 1 MiB and 10,000 data rows.">
        <input type="file" accept=".csv,text/csv" className="block w-full text-sm text-fg-2" onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void readFile(file)
        }} />
      </Field>
      {numberFormat}
      <Field label="Paste CSV" hint="Quote fields that contain commas, quotes or line breaks. Arabic and Persian digits are also supported.">
        <TextArea rows={8} mono value={source} placeholder={'Week,Planned,Delivered\nWeek 1,40,38\nWeek 2,48,46'} onChange={e => {
          readingId.current++
          if (filename) { setTitle(''); setUnit('') }
          setFileToken(undefined)
          setSample(false)
          setReading(false)
          setFilename('')
          setSource(e.target.value)
          setError('')
        }} />
      </Field>
      {reading && <p role="status" className="text-xs text-fg-3">Reading file…</p>}
    </div>}
    {error && <p role="alert" className="mt-3 text-sm text-danger-fg">{error}</p>}
  </Dialog>
}
