import { useState } from 'react'
import { Cable, Copy, MousePointer2, Webhook } from 'lucide-react'
import type { Workflow, WorkflowInvokeMap, WorkflowRunSummary } from '@shared/workflows'
import { invoke } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { useData } from '../../store/data'
import { openSettings } from '../../store/ui'
import { Button } from '../ui/Button'
import { Field, TextInput } from '../ui/Field'

type Props = { workflow: Workflow; changed: (workflow: Workflow) => void; active?: WorkflowRunSummary; checkedRuns: boolean; openActive: () => void }
type Action = WorkflowInvokeMap['workflows:webhook']['req']['action']

function TriggerSetup({ workflow, changed, active, checkedRuns, openActive }: Props) {
  const config = useData(s => s.settings?.webhooks)
  const paused = useData(s => s.settings?.background.routinesPaused)
  const listener = useAsync(() => invoke('routines:webhook-status', undefined), [config?.port, config?.enabled])
  const [token, setToken] = useState('')
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const st = !listener.loading && !listener.error && listener.data?.port === config?.port &&
    listener.data?.enabled === config?.enabled ? listener.data : undefined
  const enabled = !!workflow.webhookEnabled
  async function configure(action: Action) {
    setBusy(true); setFeedback('')
    try {
      const result = await invoke('workflows:webhook', { id: workflow.id, revision: workflow.revision, action })
      setToken(result.token ?? '')
      changed(result.workflow)
    } catch (err) { setFeedback(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  return <div className="mt-3 space-y-2 text-[12.5px] text-fg-2">
    <p>Apps on this computer can send an event as run input while fai is open.</p>
    <p role="status">{listener.error || (!st ? 'Checking local listener…' : !st.enabled ? 'Local listener is off.' :
      !st.listening ? st.error || 'Local listener is offline.' : !enabled ? 'Local listener is ready. Enable this workflow to accept events.' :
      active ? (active.status === 'waiting' ? 'Awaiting review. New events must wait for this run to finish.' : 'Run in progress. New events must wait for this run to finish.') :
      paused ? 'New workflow webhook runs are paused for all bots.' : workflow.paused ? 'This workflow is paused.' :
      workflow.steps.some(step => step.kind === 'task' && step.requiredTool && !step.requiredTool.binding) ? 'Setup needed. Bind the required tools before sending events.' :
      !checkedRuns ? 'Checking whether this workflow can accept a new event…' : 'Ready to receive local events.')}</p>
    <div className="flex flex-wrap gap-2">
      {active && <Button size="sm" onClick={openActive}>{active.status === 'waiting' ? 'Review active run' : 'View active run'}</Button>}
      {!enabled && <Button size="sm" disabled={busy} onClick={() => void configure('enable')}>Enable workflow webhook</Button>}
      {enabled && <><Button size="sm" disabled={busy} onClick={() => void configure('rotate')}>Rotate webhook token</Button>
        <Button size="sm" disabled={busy} onClick={() => void configure('disable')}>Disable workflow webhook</Button></>}
      {(!st?.listening || paused) && <Button size="sm" onClick={() => openSettings('background')}>Open webhook settings</Button>}
      {st?.enabled && !st.listening && <Button size="sm" onClick={listener.reload}>Check listener</Button>}
    </div>
    {enabled && st && <>
      <Field label="Workflow event URL"><TextInput mono readOnly value={`http://127.0.0.1:${st.port}/workflows/${workflow.id}/run`} onFocus={e => e.target.select()} /></Field>
      <Button size="sm" icon={Copy} onClick={() => { void navigator.clipboard.writeText(`http://127.0.0.1:${st.port}/workflows/${workflow.id}/run`).then(() => setFeedback('Event URL copied.'), () => setFeedback('Select the URL and copy it with your keyboard.')) }}>Copy event URL</Button>
      <p>Send a POST with <code>Authorization: Bearer &lt;token&gt;</code>, an <code>Idempotency-Key</code> for the event, and a text or JSON body. Retries with the same key and input return the original run for 24 hours.</p>
    </>}
    {token && <div className="flex flex-wrap items-end gap-2"><Field label="New webhook token" hint="Copy now. Rotating replaces the previous token.">
      <TextInput type="password" readOnly value={token} autoComplete="off" onFocus={e => e.target.select()} /></Field>
      <Button size="sm" onClick={() => { void navigator.clipboard.writeText(token).then(() => setFeedback('Token copied.'), () => setFeedback('Select the token and copy it with your keyboard.')) }}>Copy token</Button>
    </div>}
    {feedback && <p role="status">{feedback}</p>}
  </div>
}

export function WorkflowTrigger(props: Props) {
  const [open, setOpen] = useState(false)
  return <div className="wf-trigger-methods">
    <div className="wf-trigger-method"><MousePointer2 size={17} aria-hidden="true"/><div><strong>Manual start</strong><p>Choose Run workflow when you’re ready.</p></div></div>
    <div className="wf-trigger-method"><Webhook size={17} aria-hidden="true"/><div><strong>Incoming app event</strong>
      <p>{props.workflow.webhookEnabled ? 'Webhook enabled for this workflow.' : 'Receive a request from a local app.'}</p>
      <Button size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>Trigger settings</Button></div></div>
    {open && <section aria-label="Local webhook"><TriggerSetup {...props}/></section>}
    <Button size="sm" variant="ghost" icon={Cable} onClick={() => openSettings('connectors')}>Apps &amp; connections</Button>
  </div>
}
