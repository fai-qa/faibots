import { useEffect, useState } from 'react'
import { ChevronRight, MessageSquare, Play, Square } from 'lucide-react'
import { workflowIsActive, WORKFLOW_TEXT_LIMIT, type Workflow, type WorkflowRun } from '@shared/workflows'
import { invoke } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { navigate } from '../../store/ui'
import { Button } from '../ui/Button'
import { Field, TextArea } from '../ui/Field'

const LABELS = { running: 'Running', waiting: 'Awaiting review', cancelling: 'Stopping', completed: 'Completed',
  failed: 'Failed', cancelled: 'Stopped', interrupted: 'Interrupted', pending: 'Pending', done: 'Done', skipped: 'Skipped' } as const
const message = (err: unknown) => err instanceof Error ? err.message : String(err)

function RunDetail({ runId, changed }: { runId: string; changed: () => void }) {
  const detail = useAsync(() => invoke('workflows:run', { runId }), [runId])
  const run = detail.data
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const live = run?.status === 'running' || run?.status === 'cancelling'
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(detail.reload, 1000)
    return () => window.clearInterval(timer)
  }, [live, detail.reload])
  async function act(fn: () => Promise<WorkflowRun>) {
    setBusy(true); setError('')
    try { detail.setData(await fn()); changed() } catch (err) { setError(message(err)); detail.reload() }
    finally { setBusy(false) }
  }
  if (detail.error) return <p role="alert" className="text-danger-fg">{detail.error} <Button size="sm" onClick={detail.reload}>Retry</Button></p>
  if (!run) return <p className="text-fg-3">Loading run…</p>
  const current = run.steps[run.cursor]
  return <section className="mt-3 space-y-3 rounded-xl border border-line bg-pane p-4" aria-label="Run details">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h4 className="font-semibold text-fg" aria-live="polite">{LABELS[run.status]}</h4>
        <p className="text-[12px] text-fg-3">Version {run.revision} · {new Date(run.startedAt).toLocaleString()}</p></div>
      {(run.status === 'running' || run.status === 'cancelling') && <Button size="sm" icon={Square} disabled={busy || run.status === 'cancelling'} onClick={() => void act(() => invoke('workflows:cancel', { runId }))}>Stop run</Button>}
    </div>
    {run.input && <details><summary className="cursor-pointer text-[12.5px] text-fg-2">Original input</summary><p className="max-h-48 overflow-auto whitespace-pre-wrap break-words py-2 text-[13px] selectable">{run.input}</p></details>}
    <ol className="space-y-1.5">{run.steps.map((step, i) => {
      const receipt = run.receipts[i]!
      return <li key={step.id} className="rounded-lg border border-line-soft px-3 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[13px] font-medium">{i + 1}. {step.name}</span>
          <span className={'text-[12px] ' + (receipt.status === 'failed' || receipt.status === 'interrupted' ? 'text-danger-fg' : 'text-fg-3')}>{LABELS[receipt.status]}</span></div>
        {receipt.detail && <p className="mt-1 selectable break-words text-[12.5px] text-fg-2">{receipt.detail}</p>}
        {receipt.output !== undefined && <details className="mt-1"><summary className="cursor-pointer text-[12px] text-fg-2">Step output</summary>
          <p className="max-h-52 overflow-auto whitespace-pre-wrap break-words py-2 text-[13px] selectable">{receipt.output || 'Bot returned an empty reply.'}</p>
          {receipt.clipped && <p className="text-[12px] text-fg-3">The first {WORKFLOW_TEXT_LIMIT.toLocaleString()} characters were retained. Open chat for the complete reply.</p>}</details>}
        {receipt.conversationId && <Button size="sm" variant="ghost" icon={MessageSquare} onClick={() => navigate({ kind: 'conversation', id: receipt.conversationId! })}>Open chat</Button>}
      </li>
    })}</ol>
    {run.status === 'waiting' && current && <div className="space-y-2 rounded-lg bg-hover p-3">
      <h4 className="text-[13px] font-semibold">Review the current output</h4>
      <p className="max-h-52 overflow-auto whitespace-pre-wrap break-words text-[13px] selectable">{run.output || 'No text was produced before this review.'}</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="primary" disabled={busy} onClick={() => void act(() => invoke('workflows:review', { runId, stepId: current.id, approved: true }))}>Approve and continue</Button>
        <Button size="sm" disabled={busy} onClick={() => void act(() => invoke('workflows:review', { runId, stepId: current.id, approved: false }))}>Decline</Button></div>
    </div>}
    {error && <p role="alert" className="text-[13px] text-danger-fg">{error}</p>}
  </section>
}

export function WorkflowRuns({ workflow }: { workflow: Workflow }) {
  const history = useAsync(() => invoke('workflows:runs', { id: workflow.id }), [workflow.id])
  const [input, setInput] = useState('')
  const [selected, select] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const recent = history.data ?? []
  const active = recent.find(run => workflowIsActive(run.status))
  useEffect(() => {
    if (!active || active.status === 'waiting') return
    const timer = window.setInterval(history.reload, 1200)
    return () => window.clearInterval(timer)
  }, [active?.id, active?.status, history.reload])
  async function start() {
    setBusy(true); setError('')
    try {
      const run = await invoke('workflows:start', { id: workflow.id, revision: workflow.revision, input })
      history.setData([run, ...recent]); select(run.id); history.reload()
    } catch (err) { setError(message(err)); history.reload() }
    finally { setBusy(false) }
  }
  const picked = selected || recent[0]?.id
  return <div className="mt-5 space-y-5">
    <section className="space-y-2.5" aria-label="Start a run">
      <Field label="Run input" hint="Optional text for the first step and any step that reads the original input.">
        <TextArea value={input} maxLength={WORKFLOW_TEXT_LIMIT} rows={2} placeholder="Paste a brief, notes, or a client request" onChange={event => setInput(event.target.value)} /></Field>
      <div className="flex items-center gap-2"><Button variant="primary" icon={Play} disabled={workflow.paused || !history.data || !!active || busy} onClick={() => void start()}>Run workflow</Button>
        {workflow.paused && <span className="text-[12px] text-fg-3" role="status">Paused</span>}</div>
      {error && <p role="alert" className="text-[13px] text-danger-fg">{error}</p>}
    </section>
    <section className="border-t border-line pt-4"><h3 className="text-[15px] font-semibold">Run history</h3>
      {history.error && <p role="alert" className="text-[13px] text-danger-fg">{history.error} <Button size="sm" onClick={history.reload}>Retry</Button></p>}
      {history.data && !recent.length && <p className="mt-2 text-[13px] text-fg-3">Runs and step outputs will appear here.</p>}
      {recent.length > 1 && <div className="mt-2"><label className="text-[12.5px] text-fg-2">Choose run <select className="rounded-control border border-line bg-pane px-2 py-1 text-fg" value={picked} onChange={event => select(event.target.value)}>
        {recent.map(run => <option key={run.id} value={run.id}>{new Date(run.startedAt).toLocaleString()} · {LABELS[run.status]}</option>)}</select></label></div>}
      {picked && <RunDetail key={picked} runId={picked} changed={history.reload} />}
    </section>
  </div>
}
