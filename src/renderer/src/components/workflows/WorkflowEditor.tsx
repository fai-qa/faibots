import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, GitBranch, Undo2, X } from 'lucide-react'
import type { Bot } from '@shared/domain'
import { botInactive } from '@shared/bot-availability'
import { validateWorkflow, WORKFLOW_STEP_LIMIT, type Workflow, type WorkflowDraft, type WorkflowRun, type WorkflowStep } from '@shared/workflows'
import { errorMessage, invoke } from '../../lib/bridge'
import { confirmDialog, navigate, toast, useUi } from '../../store/ui'
import { Button, IconButton } from '../ui/Button'
import { WorkflowMap } from './WorkflowMap'
import { copyWorkflowLayout, writeLayout, type WorkflowConnectionEdit, type WorkflowPortOrigin } from './workflow-canvas-model'
import { alignedReceipts, connectSteps, incompleteStep, insertConnectedStep, makeStep, moveStep, removeStep, type AddStepKind } from './workflow-editing'
import { WorkflowAddStep, WorkflowStepPanel } from './WorkflowStepPanel'
import { clearWorkflowReturn, editorReturn, hasWorkflowReturn, rememberWorkflowReturn, type WorkflowReturn } from './workflow-return'
import './workflow-editor.css'

interface EditorProps {
  initial: WorkflowDraft
  deleted?: boolean
  bots: Bot[]
  saved: (value: Workflow) => void
  close: () => void
  toolbar?: ReactNode
  sidebar?: ReactNode
  onDirtyChange?: (dirty: boolean) => void
  onSelectEndpoint?: (node: 'input' | 'finish') => void
  onInspectStep?: () => void
  workflowKey?: string
  testStep?: (id: string) => void
  result?: WorkflowRun
  viewResult?: (id: string) => void
}

type Panel = { type: 'add'; index: number; origin?: WorkflowPortOrigin } | { type: 'step'; id: string } | { type: 'endpoint'; id: 'input' | 'finish' } | null

export function WorkflowEditor({ initial, deleted, bots, saved, close, toolbar, sidebar, onDirtyChange, onSelectEndpoint, onInspectStep, workflowKey, testStep, result, viewResult }: EditorProps) {
  const [restored] = useState(() => editorReturn(initial))
  const [original, setOriginal] = useState(() => restored?.initial ?? { ...initial, name: initial.name || 'Untitled workflow' })
  const [draft, setDraft] = useState<WorkflowDraft>(() => restored?.draft ?? original)
  const [localKey] = useState(() => restored?.key || initial.id || 'draft-' + crypto.randomUUID())
  const key = initial.id ? workflowKey || initial.id : localKey
  const [panel, setPanel] = useState<Panel>(() => {
    if (restored?.stepId && draft.steps.some(item => item.id === restored.stepId)) return { type: 'step', id: restored.stepId }
    if (restored?.insertIndex !== undefined) return { type: 'add', index: Math.min(restored.insertIndex, draft.steps.length), origin: restored.insertOrigin }
    const unbound = !draft.id && !restored && draft.steps.find(step => step.kind === 'task' && step.requiredTool && !step.requiredTool.binding)
    if (unbound) return { type: 'step', id: unbound.id }
    return draft.steps.length ? null : { type: 'add', index: 0 }
  })
  const [undo, setUndo] = useState<{ steps: WorkflowStep[]; label: string } | null>(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const generation = useRef(0)
  const opener = useRef<HTMLElement | null>(null)
  const title = useRef<HTMLInputElement>(null)
  const dirty = draft.name !== original.name || JSON.stringify(draft.steps) !== JSON.stringify(original.steps)
  const receipts = alignedReceipts(draft, dirty, result)
  const step = panel?.type === 'step' ? draft.steps.find(item => item.id === panel.id) : undefined
  const selectedIndex = step ? draft.steps.indexOf(step) : -1
  const side = Boolean(sidebar || panel?.type === 'add' || step)
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  useEffect(() => {
    // The parent has already selected the returning workflow. Consume this snapshot once.
    if (restored) clearWorkflowReturn(restored.key)
  }, [restored])
  useEffect(() => {
    const mounted = ++generation.current
    if (!initial.id) return () => queueMicrotask(() => {
      // In development StrictMode reconnects effects on a still-mounted editor.
      if (generation.current === mounted && !hasWorkflowReturn(localKey)) writeLayout(localKey, {})
    })
  }, [initial.id, localKey])
  function snapshot(): WorkflowReturn {
    return { initial: original, draft, key, stepId: panel?.type === 'step' ? panel.id : undefined,
      insertIndex: panel?.type === 'add' ? panel.index : undefined, insertOrigin: panel?.type === 'add' ? panel.origin : undefined }
  }
  useEffect(() => useUi.subscribe((next, prev) => {
    const hasDraft = dirty || (!draft.id && draft.steps.length > 0)
    if (prev.route === next.route || prev.route.kind !== 'workflows' || !hasDraft) return
    if (next.route.kind === 'workflows') {
      const { workflowId, runId, reviewRevision } = next.route
      if (workflowId === undefined && runId === undefined && reviewRevision === undefined) return
      if (workflowId && workflowId === draft.id) return
    }
    rememberWorkflowReturn(snapshot(), prev.route)
  }), [dirty, original, draft, key, panel])
  function manageApps() {
    const route = useUi.getState().route
    rememberWorkflowReturn(snapshot(), route.kind === 'workflows' ? route : {})
    navigate({ kind: 'settings', section: 'connectors' })
  }
  const newer = Boolean(initial.id && initial.id === original.id && (initial.revision ?? 0) > (original.revision ?? 0))
  useEffect(() => {
    if (!newer || dirty || pending.current) return
    setOriginal(initial); setDraft(initial); setUndo(null)
  }, [initial, newer, dirty])

  function showLocal(next: Panel) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    onInspectStep?.()
    setPanel(next)
    setError('')
  }
  function closePanel() {
    setPanel(null)
    setError('')
    if (opener.current?.isConnected) opener.current.focus()
    else title.current?.focus()
  }
  function changeSteps(steps: WorkflowStep[]) {
    setDraft(current => ({ ...current, steps }))
    setError('')
  }
  function update(next: WorkflowStep) {
    // Editing a step starts a new operation. A structural undo must never discard its new text.
    setUndo(null)
    changeSteps(draft.steps.map(item => item.id === next.id ? next : item))
  }
  function structure(label: string, make: () => WorkflowStep[], nextPanel?: Panel) {
    if (pending.current) return false
    try {
      const next = make()
      setUndo({ steps: draft.steps, label })
      changeSteps(next)
      if (nextPanel !== undefined) setPanel(nextPanel)
      return true
    } catch (err) { setError(errorMessage(err)); return false }
  }
  function openPicker(index: number, origin?: WorkflowPortOrigin) {
    if (draft.steps.length >= WORKFLOW_STEP_LIMIT) { setError('A workflow can contain up to ' + WORKFLOW_STEP_LIMIT + ' steps.'); return }
    showLocal({ type: 'add', index, origin: origin ?? { kind: 'next', stepId: draft.steps[index - 1]?.id } })
  }
  function addConnected(origin: WorkflowPortOrigin, kind: AddStepKind) {
    if (draft.steps.length >= WORKFLOW_STEP_LIMIT) { setError('A workflow can contain up to ' + WORKFLOW_STEP_LIMIT + ' steps.'); return }
    const next = makeStep(kind, (bots.find(bot => bot.isPrimary) ?? bots.find(bot => !botInactive(bot)))?.id ?? '', crypto.randomUUID())
    const added = structure('Step added', () => insertConnectedStep(draft.steps, origin, next), { type: 'step', id: next.id })
    if (added) { onInspectStep?.(); return next.id }
  }
  function connect(edit: WorkflowConnectionEdit) {
    const changed = structure('Connection changed', () => connectSteps(draft.steps, edit), null)
    if (changed) onInspectStep?.()
    return changed
  }
  async function discard() {
    if (pending.current) return
    if (dirty && !await confirmDialog({ title: 'Discard workflow changes?', body: 'Your edits since the last save will be lost.', confirmLabel: 'Discard changes', danger: true })) return
    clearWorkflowReturn(key)
    if (!original.id) { writeLayout(key, {}); close(); return }
    const latest = newer ? initial : original
    setOriginal(latest); setDraft(latest); setUndo(null); setError(''); setPanel(null)
  }
  async function save() {
    if (pending.current) return
    setError('')
    if (!draft.name.trim()) { setError('Give this workflow a name.'); title.current?.focus(); return }
    if (!draft.steps.length) { openPicker(0); setError('Add a step before saving.'); return }
    const issue = incompleteStep(draft, bots.map(bot => bot.id))
    if (issue) { showLocal({ type: 'step', id: issue.id }); setError(issue.error); return }
    try {
      const valid = validateWorkflow(draft)
      pending.current = true
      setSaving(true)
      const result = await invoke('workflows:save', deleted ? valid : { id: draft.id, revision: draft.revision, ...valid })
      clearWorkflowReturn(key, draft)
      if (!original.id || deleted) { copyWorkflowLayout(key, result.id); if (key !== result.id) writeLayout(key, {}) }
      // A different editor may already own the parent's dirty state, even if
      // the user has since navigated back to this very same workflow ID.
      if (!title.current) return
      setOriginal(result); setDraft(result); setUndo(null); onDirtyChange?.(false); saved(result)
    } catch (err) {
      if (hasWorkflowReturn(key)) toast('Workflow could not be saved. Return to your draft to review it.', 'error')
      setError(errorMessage(err))
    }
    finally { pending.current = false; setSaving(false) }
  }
  return <section className="wf-studio" aria-label="Workflow editor" onKeyDown={e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      if (deleted) setError('Choose Save as new workflow to keep your edits.')
      else if (dirty || !draft.id) void save()
    }
  }}>
    <header className="wf-studio-bar"><div className="wf-studio-name"><GitBranch size={17} aria-hidden="true"/>
      <input ref={title} aria-label="Workflow name" maxLength={100} placeholder="Workflow name" value={draft.name} disabled={saving}
        onChange={e => { setDraft({ ...draft, name: e.target.value }); setError('') }} />
      <span className={'wf-save-state' + (dirty || !draft.id ? ' wf-unsaved' : '')}>{saving ? 'Saving…' : dirty ? 'Unsaved' : draft.id ? 'Saved' : 'Draft'}</span></div>
      <div className="wf-bar-actions" inert={saving}>{toolbar}
        {(dirty || !draft.id) && <><Button size="sm" variant="ghost" onClick={() => void discard()} disabled={saving}>{draft.id ? 'Discard changes' : 'Cancel'}</Button>
          <Button size="sm" variant="primary" onClick={() => void save()} disabled={saving}>{deleted ? 'Save as new workflow' : 'Save workflow'}</Button></>}</div></header>
    {error && <div role="alert" className="wf-error"><AlertCircle size={15}/><span>{error}</span><IconButton size="sm" label="Dismiss error" icon={X} onClick={() => setError('')}/></div>}
    {deleted ? <div role="status" className="wf-error"><AlertCircle size={15}/><span>This workflow was deleted. You can save your edits as a new workflow.</span></div>
      : newer && dirty && <div role="status" className="wf-error"><AlertCircle size={15}/><span>A newer version was saved. Discard changes to open it. Your edits are still here.</span></div>}
    <div className={'wf-author-body' + (side ? ' wf-with-side' : '')} inert={saving}>
      <div className="wf-canvas-slot"><WorkflowMap workflowKey={key} steps={draft.steps} bots={bots} webhook={!deleted && 'webhookEnabled' in initial && initial.webhookEnabled === true}
        selected={step?.id} selectedEndpoint={panel?.type === 'endpoint' && sidebar ? panel.id : undefined} receipts={receipts}
        select={id => showLocal({ type: 'step', id })} onSelectEndpoint={id => {
          setPanel({ type: 'endpoint', id }); setError(''); onSelectEndpoint?.(id)
        }} onInsert={openPicker} onConnect={connect} onAddConnected={addConnected} />
        {undo && <div className="wf-undo" role="status"><span>{undo.label}</span><button type="button" onClick={() => {
          changeSteps(undo.steps); setPanel(null); setUndo(null)
        }}><Undo2 size={13}/>Undo</button></div>}</div>
      {sidebar || (panel?.type === 'add' ? <WorkflowAddStep key={'add:' + panel.index}
        after={panel.origin ? draft.steps.find(item => item.id === panel.origin?.stepId)?.name : draft.steps[panel.index - 1]?.name}
        otherwise={panel.origin?.kind === 'otherwise'} add={kind => addConnected(panel.origin ?? { kind: 'next', stepId: draft.steps[panel.index-1]?.id }, kind)} close={closePanel}/> :
        step ? <WorkflowStepPanel key={step.id} step={step} steps={draft.steps} bots={bots} update={update} close={closePanel} manageApps={manageApps}
          move={offset => structure('Step moved', () => moveStep(draft.steps, selectedIndex, offset))}
          remove={() => structure('Step removed', () => removeStep(draft.steps, step.id), null)}
          testStep={draft.id && !dirty && !deleted ? testStep : undefined} receipt={receipts?.[selectedIndex]} result={result} viewResult={viewResult} /> : null)}
    </div>
  </section>
}
