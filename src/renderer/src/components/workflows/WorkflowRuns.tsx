import { useEffect, useState } from 'react'
import { MessageSquare, Play, Square } from 'lucide-react'
import { workflowIsActive, WORKFLOW_TEXT_LIMIT, type Workflow, type WorkflowRun } from '@shared/workflows'
import { invoke, on } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { navigate } from '../../store/ui'
import { Button } from '../ui/Button'
import { Field, TextArea } from '../ui/Field'
import { recordedInput } from './run-input'
import { WorkflowTrigger } from './WorkflowTrigger'
import { requiredPath, workflowToolIssue } from '@shared/workflow-access'
import { availabilityIssue } from '@shared/bot-availability'
import { modelSetupIssue } from '../../lib/providers'
import { useData } from '../../store/data'

const LABELS = { running: 'Running', waiting: 'Awaiting review', cancelling: 'Stopping', completed: 'Completed',
  failed: 'Failed', cancelled: 'Stopped', interrupted: 'Interrupted', pending: 'Pending', done: 'Done', skipped: 'Skipped' } as const
const message = (err: unknown) => err instanceof Error ? err.message : String(err)

function RunDetail({ runId, updatedAt, changed }: { runId: string; updatedAt?: number; changed: () => void }) {
  const detail = useAsync(() => invoke('workflows:run', { runId }), [runId, updatedAt])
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
        <p className="break-words text-[12px] text-fg-3"><bdi>{run.name}</bdi> · Version {run.revision} · {run.testStepId ? 'Step test' : run.via === 'webhook' ? 'Incoming event' : 'Manual run'} · {run.id.slice(0, 8)} · Started {new Date(run.startedAt).toLocaleString()}</p></div>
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
        {!!receipt.toolCalls?.length && <details className="mt-1"><summary className="cursor-pointer text-[12px] text-fg-2">Recorded tool calls</summary>
          <ul className="py-1 text-[12px] text-fg-2">{receipt.toolCalls.map(tool => <li key={tool.name+':'+tool.status} className="break-all">{tool.name} · {tool.status}{tool.count > 1 ? ` × ${tool.count}` : ''}</li>)}</ul></details>}
        {receipt.conversationId && <Button size="sm" variant="ghost" icon={MessageSquare} onClick={() => navigate({ kind: 'conversation', id: receipt.conversationId! })}>Open chat</Button>}
      </li>
    })}</ol>
    {run.status === 'completed' && <details><summary className="cursor-pointer text-[13px] font-medium">Run output</summary>
      <p className="max-h-52 overflow-auto whitespace-pre-wrap break-words py-2 text-[13px] selectable">{run.output || 'This run finished with an empty output.'}</p></details>}
    {run.status === 'waiting' && current && <div className="space-y-2 rounded-lg bg-hover p-3">
      <h4 className="text-[13px] font-semibold">Review the current output</h4>
      <p className="max-h-52 overflow-auto whitespace-pre-wrap break-words text-[13px] selectable">{run.output || 'No text was produced before this review.'}</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="primary" disabled={busy} onClick={() => void act(() => invoke('workflows:review', { runId, stepId: current.id, approved: true }))}>Approve and continue</Button>
        <Button size="sm" disabled={busy} onClick={() => void act(() => invoke('workflows:review', { runId, stepId: current.id, approved: false }))}>Decline</Button></div>
    </div>}
    {error && <p role="alert" className="text-[13px] text-danger-fg">{error}</p>}
  </section>
}

export type RunPanel = 'run' | 'history' | 'trigger'

export function WorkflowRuns({ workflow, changed, panel, testStepId, openRunId, inspect, reviewRequired }: {
  workflow: Workflow; changed: (value: Workflow) => void; panel: RunPanel; testStepId?: string
  openRunId?: string; inspect: (id: string) => void; reviewRequired?: boolean
}) {
  const history = useAsync(() => invoke('workflows:runs', { id: workflow.id }), [workflow.id])
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const recent = history.data ?? []
  const active = recent.find(run => workflowIsActive(run.status))
  const previous = recent.find(run => !workflowIsActive(run.status) && (!run.testStepId || run.testStepId === testStepId))
  const testStep = workflow.steps.find(step => step.id === testStepId)
  const bots = useData(s => s.botMap)
  const providers = useData(s => s.providers)
  const connections = useData(s => s.mcp)
  const settings = useData(s => s.settings)
  const steps = testStep ? [testStep] : workflow.steps
  const required = requiredPath(steps)
  const participants = steps.flatMap(step => {
    if (step.kind !== 'task') return []
    const bot = bots.get(step.botId)
    const provider = providers.find(item => item.id === bot?.model.providerId)
    const tool = step.requiredTool
    const issue = availabilityIssue(bot) ?? modelSetupIssue(bot?.model, providers)?.message ??
      (bot && tool && workflowToolIssue(tool, bot, settings, connections))
    const model = bot?.model.modelId || provider?.defaultModelId
    const route = [model, provider?.label].filter(Boolean).join(' · ')
    return [{ step, bot, route, tool, issue, mandatory: required.has(step.id) }]
  })
  const startBlocked = reviewRequired || workflow.paused || !history.data || !!history.error || !!active || busy ||
    (!!testStepId && !testStep) || participants.some(p => p.mandatory && !!p.issue)
  useEffect(() => on('workflows:runs-changed', history.reload), [history.reload])
  useEffect(() => {
    const running = active && active.status !== 'waiting'
    if (!running && !workflow.webhookEnabled) return
    const timer = window.setInterval(history.reload, running ? 1200 : 5000)
    return () => window.clearInterval(timer)
  }, [active?.id, active?.status, workflow.webhookEnabled, history.reload])

  async function start() {
    if (startBlocked) return
    setBusy(true); setError('')
    try {
      const run = await invoke('workflows:start', { id: workflow.id, revision: workflow.revision, input,
        ...(testStepId && {stepId: testStepId}) })
      inspect(run.id)
    } catch (err) { setError(message(err)); history.reload() }
    finally { setBusy(false) }
  }

  async function useLastInput(eventOnly = false) {
    setBusy(true); setError('')
    try {
      for (const entry of recent) {
        if (eventOnly && entry.via !== 'webhook') continue
        if (workflowIsActive(entry.status) || (entry.testStepId && entry.testStepId !== testStepId)) continue
        const value = recordedInput(await invoke('workflows:run', {runId:entry.id}), testStepId)
        if (value !== undefined) { setInput(value); return }
      }
      setError('This step has no recorded input yet. Enter a sample below.')
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  const picked = openRunId ? recent.find(run => run.id === openRunId) : recent[0]
  const failure = history.error && <p role="alert" className="text-danger-fg">{history.error} <Button size="sm" onClick={history.reload}>Retry</Button></p>
  if (panel === 'trigger') return <>
    <WorkflowTrigger workflow={workflow} changed={changed} checkedRuns={!!history.data && !history.error} active={active}
      openActive={() => { if (active) inspect(active.id) }} />
    {failure}</>

  if (panel === 'history') return <section aria-label="Run history">
    {failure}
    {!history.data && !history.error && <p role="status">Loading history…</p>}
    {history.data && !recent.length && <p className="text-fg-3">Run this workflow to see each step’s result here.</p>}
    {history.data && openRunId && !recent.some(run => run.id === openRunId) && <p role="status">The linked run is no longer in recent history.</p>}
    {(recent.length > 1 || !!recent.length && !picked) && <Field label="Choose run"><select className="w-full rounded-control border border-line bg-pane p-2 text-fg"
      value={picked?.id ?? ''} onChange={event => inspect(event.target.value)}>{!picked && <option value="" disabled>Choose a recent run</option>}{recent.map(run => <option key={run.id} value={run.id}>
        {new Date(run.startedAt).toLocaleString()} · {run.testStepId ? 'Step test · ' : ''}{LABELS[run.status]}</option>)}</select></Field>}
    {picked && <RunDetail key={picked.id} runId={picked.id} updatedAt={picked.updatedAt} changed={history.reload}/>}
  </section>
  return <section className="space-y-3" aria-label="Start a run">
    {participants.length > 0 && <div className="space-y-2 text-[12.5px] text-fg-2">
      <p>Each step uses the assigned model and its usual permissions. Provider charges may apply.</p>
      <ul className="divide-y divide-line-soft rounded-control border border-line px-2.5">
        {participants.map(({ step, bot, route, tool, issue, mandatory }) => <li key={step.id} className="break-words py-2">
          <bdi className="font-medium text-fg">{step.name}</bdi>{!mandatory && ' · Conditional'}
          <div>{bot && <bdi>@{bot.handle} · </bdi>}{route}</div>
          {tool && <div>Requires <bdi>{tool.connection} · {tool.name}</bdi></div>}
          {issue && <p role="status" className="text-warn-fg">{issue}</p>}
        </li>)}
      </ul>
    </div>}
    {testStep && <p className="text-[13px] text-fg-2">Test <strong>{testStep.name}</strong> with the input below. Only this step runs, with its usual permissions.</p>}
    <Field label={testStep ? 'Step input' : 'Run input'} hint={testStep ? 'Use the text this step would receive.' : 'Optional starting text for the workflow.'}>
      <TextArea value={input} disabled={busy} maxLength={WORKFLOW_TEXT_LIMIT} rows={5} placeholder="Paste a request or notes" onChange={e => setInput(e.target.value)} /></Field>
    <div className="flex flex-wrap gap-1"><Button size="sm" disabled={busy} onClick={() => setInput('Order 104 is ready. Please prepare a pickup summary for Friday.')}>Use example</Button>
      {previous && <Button size="sm" disabled={busy} onClick={() => void useLastInput()}>Use last input</Button>}
      {recent.some(entry => entry.via === 'webhook' && !workflowIsActive(entry.status)) && <Button size="sm" disabled={busy} onClick={() => void useLastInput(true)}>Use last event</Button>}</div>
    {active && <Button size="sm" onClick={() => inspect(active.id)}>{active.status === 'waiting' ? 'Review active run' : 'View active run'}</Button>}
    <Button variant="primary" icon={Play} disabled={startBlocked} onClick={() => void start()}>{testStepId ? 'Run this step' : 'Start run'}</Button>
    {testStepId && !testStep && <p role="status">This step was removed. Choose another step to test.</p>}
    {workflow.paused && <p role="status">Resume this workflow to start a run.</p>}
    {error && <p role="alert" className="text-danger-fg">{error}</p>}{failure}
  </section>
}
