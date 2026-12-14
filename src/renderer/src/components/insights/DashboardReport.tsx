import { useMemo, useState } from 'react'
import type { DashboardCard } from '@shared/dashboard'
import type { DashboardReport, ReportCard } from '@shared/dashboard-report'
import { Download, LibraryBig } from 'lucide-react'
import { errorMessage, invoke } from '../../lib/bridge'
import { useAsync, useDebounced } from '../../lib/hooks'
import { confirmDialog, toast } from '../../store/ui'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { ExportButtons } from '../ui/ExportButtons'
import { Field, TextArea, TextInput } from '../ui/Field'
import { reportHtml } from './report-html'
import { checkDraftCharts } from './reviewed-charts'

function ReportPreview({ report }: { report: DashboardReport }) {
  const html = useMemo(() => reportHtml(report), [report])
  return <iframe title="Report page preview" sandbox="" srcDoc={html} className="h-[min(50vh,550px)] w-full rounded-control border border-line bg-white" />
}

export function PublishedReportDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const result = useAsync(() => invoke('reports:get', { id }), [id])
  const report = result.data?.id === id ? result.data : undefined
  const [removing,setRemoving] = useState(false)
  function download() {
    if (!report) return
    const url = URL.createObjectURL(new Blob([reportHtml(report)], { type:'text/html;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = (report.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').replace(/[. ]+$/,'').slice(0,100) || 'fai-report')+'.html'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
  async function remove() {
    if (!report || !await confirmDialog({title:'Remove this published report?',body:report.title,confirmLabel:'Remove',danger:true})) return
    setRemoving(true)
    try { await invoke('reports:remove',{id}); toast('Report removed'); onClose() }
    catch (err) { toast(errorMessage(err),'error'); setRemoving(false) }
  }
  return <Dialog title={report?.title ?? 'Published report'} width={800} onClose={onClose}
    footer={<><Button size="sm" disabled={!report || removing} onClick={() => void remove()}>Remove from Library</Button>
      <Button variant="primary" size="sm" icon={Download} disabled={!report} onClick={download}>Download HTML</Button></>}>
    {result.error ? <div role="alert">{result.error} <Button size="sm" onClick={result.reload}>Retry</Button></div>
      : report ? <div className="space-y-4"><ExportButtons disabled={removing} source={() => report} />
        <ReportPreview report={report} /></div> : <p role="status">Opening report…</p>}
  </Dialog>
}

export function PublishReportDialog({ cards, onClose, onPublished }: {
  cards: DashboardCard[]; onClose: () => void; onPublished: (id: string) => void
}) {
  const available = useMemo(() => cards.filter((c): c is DashboardCard & {content: ReportCard['content']} => c.content.kind !== 'live'), [cards])
  const [selected, setSelected] = useState<string[]>(() => available.slice(0,24).map(c => c.id))
  const [title,setTitle] = useState('')
  const [summary,setSummary] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [requestId] = useState(() => crypto.randomUUID())
  const [createdAt] = useState(() => Date.now())
  const included = useMemo(() => available.filter(c => selected.includes(c.id)), [available, selected])
  const draftPreview = useMemo<DashboardReport>(() => ({ id:'preview', title:title.trim() || 'Untitled report', summary:summary.trim(),
    cards:included.map(({ title, updatedAt, content, linkedSource }) => ({
      title, updatedAt, content, ...(linkedSource?.error ? { sourceUnavailable: true as const } : {})
    })), createdAt, cardCount:included.length }), [title, summary, included, createdAt])
  const preview = useDebounced(draftPreview, 300)
  async function publish() {
    if (busy || !included.length || !title.trim()) return
    setBusy(true); setError('')
    try {
      const useLastSaved = included.filter(c => c.linkedSource?.error).map(c => c.id)
      const saved = await invoke('reports:publish',{requestId,title:title.trim(),summary:summary.trim(),cards:included.map(({id,updatedAt}) => ({id,updatedAt})),
        ...(useLastSaved.length ? { useLastSaved } : {})})
      onPublished(saved.id)
    } catch (err) { setError(errorMessage(err)); setBusy(false) }
  }
  return <Dialog title="Publish a report" width={800} onClose={() => { if (!busy) onClose() }} description="Save a fixed copy of the selected cards to your workspace Library. You can download the finished page to share."
    footer={<><Button size="sm" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="primary" size="sm" icon={LibraryBig} disabled={busy || !title.trim() || included.length === 0} onClick={() => void publish()}>Publish to Library</Button></>}>
    <div className="space-y-4">
      <Field label="Report title"><TextInput maxLength={100} value={title} onChange={e=>setTitle(e.target.value)} placeholder="Weekly delivery review" /></Field>
      <Field label="Executive summary (optional)"><TextArea rows={2} maxLength={1000} value={summary} onChange={e=>setSummary(e.target.value)} /></Field>
      <fieldset><legend className="mb-1.5 text-ui font-medium">Cards to include · {included.length} of 24</legend>
        <div className="max-h-36 overflow-auto rounded-control border border-line">{available.map(card => <label className="flex items-center gap-2 px-3 py-1.5 text-ui hover:bg-hover" key={card.id}>
          <input type="checkbox" checked={selected.includes(card.id)} disabled={!selected.includes(card.id) && included.length >= 24}
            onChange={e => setSelected(e.target.checked ? [...selected,card.id] : selected.filter(id => id !== card.id))} />
          <span className="min-w-0 break-words">{card.title}{card.linkedSource?.error && <span className="text-warn-fg"> · Refresh failed</span>}</span></label>)}</div></fieldset>
      {included.length > 0 && <>
        {included.some(c => c.linkedSource?.error) && <p role="status" className="text-ui text-warn-fg">
          A linked file could not refresh. The report will flag its last saved values. You can uncheck that chart or cancel and refresh it first.
        </p>}
        <ExportButtons source={async () => {
          await checkDraftCharts(included)
          return draftPreview
        }} disabled={busy} />
        <ReportPreview report={preview} />
      </>}
      {error && <p role="alert" className="text-ui text-danger-fg">{error}</p>}
    </div>
  </Dialog>
}
