import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, Clock3, FolderOpen, GitBranch, LayoutGrid, MoreHorizontal, Play, Plus, Upload, X } from 'lucide-react'
import type { Workflow, WorkflowDraft } from '@shared/workflows'
import { useAsync } from '../../lib/hooks'
import { invoke, on } from '../../lib/bridge'
import { useData } from '../../store/data'
import { confirmDialog, navigate, toast, useUi } from '../../store/ui'
import { Button } from '../ui/Button'
import { WorkflowEditor } from './WorkflowEditor'
import { WorkflowGallery } from './WorkflowGallery'
import { WorkflowTransfer } from './WorkflowTransfer'
import { WorkflowOrganization } from './WorkflowOrganization'
import { workflowTemplate, type TemplateId } from './templates'
import { WorkflowRuns, type RunPanel } from './WorkflowRuns'
import { useWorkflowResult } from './use-workflow-result'
import { readWorkflowReturn } from './workflow-return'
import './workflow-workspace.css'

type Panel = { kind: RunPanel | 'manage' | 'finish' | 'changed'; runId?: string; stepId?: string; revision?: number }
const panelNames = { run:'Run workflow', history:'Run history', trigger:'Start trigger', manage:'Workflow settings', finish:'Workflow result', changed:'Review workflow' }

export function WorkflowsView() {
  const bots = useData(s => s.bots)
  const route = useUi(s => s.route)
  const entry = route.kind === 'workflows' ? route : undefined
  const list = useAsync(() => invoke('workflows:list', undefined), [])
  useEffect(() => on('workflows:changed', list.reload), [list.reload])
  // Only the general Workflows page may choose an initial canvas from the list.
  const requestedId = entry?.workflowId ?? (entry?.runId !== undefined || entry?.reviewRevision !== undefined ? '' : undefined)
  const [returning] = useState(() => requestedId === '' ? undefined : readWorkflowReturn(entry))
  const lastRoute = useRef(returning ? entry : undefined)
  const [selected, select] = useState(returning?.initial.id ?? requestedId)
  const [draft, setDraft] = useState<WorkflowDraft | null>(returning && !returning.initial.id ? returning.initial : null)
  const [draftKey, resetDraft] = useState(() => returning?.key ?? 'draft:'+crypto.randomUUID())
  // Keep the same editor mounted if another window deletes a workflow with unsaved edits.
  const [editing, setEditing] = useState(returning?.initial)
  const dirty = !!editing
  const [gallery, showGallery] = useState(false)
  const [panel, setPanel] = useState<Panel | null>(!returning && entry?.runId ? {kind:'history', runId:entry.runId} : null)
  const [transfer, setTransfer] = useState<'import' | Workflow | null>(null)
  const switcher = useRef<HTMLDetailsElement>(null)
  const workflows = list.data ?? []
  const folders = [...new Set(workflows.map(item => item.folder ?? ''))].sort()
  const current = selected === undefined ? workflows[0] : workflows.find(item => item.id === selected)
  useEffect(() => { if (selected === undefined && current) select(current.id) }, [selected, current])
  const bot = bots.find(item => item.isPrimary) ?? bots[0]
  const missing = !draft && selected !== undefined && !current
  const initial = draft ?? current ?? (missing && editing?.id === selected ? editing : undefined)
  const editorKey = draft ? draftKey : initial?.id
  const activeEditor = useRef(editorKey)
  useLayoutEffect(() => { activeEditor.current = editorKey }, [editorKey])
  const onDirtyChange = useCallback((changed: boolean) => {
    setEditing(original => changed ? original ?? initial : undefined)
  }, [initial])
  const savedFlow = draft ? undefined : current
  const [pinnedRun, setPinnedRun] = useState(!returning && entry?.workflowId && entry.runId
    ? {workflowId:entry.workflowId, runId:entry.runId} : undefined)
  const selectedRun = pinnedRun?.workflowId === savedFlow?.id ? pinnedRun?.runId : undefined
  const { result, activeRun } = useWorkflowResult(gallery ? undefined : savedFlow?.id, selectedRun)

  useEffect(() => {
    if (!list.data || lastRoute.current === entry) return
    lastRoute.current = entry
    if (!entry) return
    if (requestedId === undefined) {
      // Back from a command may return to the general page without remounting this view.
      if (dirty || draft) return
      setPanel(null); setPinnedRun(undefined)
      const previous = readWorkflowReturn()
      if (previous) {
        select(previous.initial.id); setEditing(previous.initial); showGallery(false)
        if (!previous.initial.id) { setDraft(previous.initial); resetDraft(previous.key) }
      } else if (missing) select(undefined)
      return
    }
    const workflowId = requestedId
    const { runId, reviewRevision } = entry
    const target = list.data.find(item => item.id === workflowId)
    if (draft || selected !== workflowId) setEditing(workflowId ? readWorkflowReturn(entry)?.initial : undefined)
    setPinnedRun(runId ? {workflowId, runId} : undefined)
    select(workflowId); setDraft(null); showGallery(false)
    if (runId) setPanel({kind:'history', runId})
    else if (!target || reviewRevision === undefined) setPanel(null)
    else if (target.paused) setPanel({kind:'manage'})
    else setPanel({kind:target.revision === reviewRevision ? 'run' : 'changed', revision:reviewRevision})
  }, [entry, requestedId, list.data, dirty, draft, selected, missing])

  function closeSwitcher() { if (switcher.current) switcher.current.open = false }
  async function leave(action: () => void) {
    closeSwitcher()
    if (dirty && !await confirmDialog({title:'Discard workflow changes?', body:'Your latest edits have not been saved.', confirmLabel:'Discard changes'})) return
    setEditing(undefined); setPanel(null); action()
  }
  function openDraft(value: WorkflowDraft) {
    setDraft(value); resetDraft('draft:'+crypto.randomUUID()); showGallery(false); setPanel(null)
  }
  function create(id: TemplateId) { void leave(() => openDraft(workflowTemplate(id, bot?.id ?? ''))) }
  function saved(workflow: Workflow) {
    if (activeEditor.current !== editorKey) { list.reload(); return }
    if (workflow.id !== savedFlow?.id) { setPanel(null); setPinnedRun(undefined) }
    list.setData([workflow, ...workflows.filter(item => item.id !== workflow.id)])
    select(workflow.id); setEditing(undefined); setDraft(null); showGallery(false); list.reload()
  }
  async function remove(workflow: Workflow) {
    if (!await confirmDialog({title:'Delete workflow?',body:`This removes “${workflow.name}” and its run history. Your bot chats stay available. To keep past results, pause new runs instead.`,confirmLabel:'Delete workflow',danger:true})) return
    try {
      await invoke('workflows:delete',{id:workflow.id,revision:workflow.revision})
      if (activeEditor.current !== editorKey) { list.reload(); return }
      list.setData(workflows.filter(item => item.id !== workflow.id)); setPanel(null); list.reload()
    } catch (err) { toast(err instanceof Error ? err.message : String(err),'error') }
  }
  function inspect(runId: string) {
    if (activeEditor.current !== editorKey) return
    if (savedFlow) setPinnedRun({workflowId:savedFlow.id,runId})
    setPanel({kind:'history',runId})
  }
  // Match the command menu's short ID when the folder and name alone cannot identify a workflow.
  function suffix(flow: Workflow) {
    return workflows.some(other => other.id !== flow.id && other.folder === flow.folder && other.name === flow.name)
      ? flow.id.slice(-6) : undefined
  }
  const version = savedFlow && [savedFlow.folder, 'Version ' + savedFlow.revision, suffix(savedFlow)].filter(Boolean).join(' · ')
  const actions = <>
    <details ref={switcher} className="wf-switcher" onBlur={e => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) closeSwitcher()
    }} onKeyDown={e => { if (e.key === 'Escape') {closeSwitcher(); switcher.current?.querySelector('summary')?.focus()} }}>
      <summary aria-label="All workflows" title="All workflows"><FolderOpen size={15}/><span>Workflows</span><ChevronDown size={13}/></summary>
      <nav aria-label="Saved workflows">
        {folders.map(folder => <div key={folder} role="group" aria-label={folder || 'Unfiled'}>
          {folder && <small>{folder}</small>}
          {workflows.filter(item => (item.folder ?? '') === folder).map(item => <button key={item.id}
            aria-current={!draft && item.id === current?.id ? 'true' : undefined}
            onClick={() => {
              if (!draft && item.id === current?.id) { closeSwitcher(); return }
              void leave(() => {select(item.id); setDraft(null); showGallery(false)})
            }}>
            <GitBranch size={14}/>{item.name}{suffix(item) && <small>{item.id.slice(-6)}</small>}{item.paused && <small>Paused</small>}</button>)}</div>)}
        <button onClick={() => create('blank')}><Plus size={15}/>New workflow</button>
        <button onClick={() => void leave(() => {setDraft(null); showGallery(true)})}><LayoutGrid size={15}/>Workflow templates</button>
        <button onClick={() => {closeSwitcher(); setTransfer('import')}}><Upload size={15}/>Import workflow</button>
      </nav>
    </details>
    {savedFlow && <>
      <Button size="sm" icon={Clock3} aria-label="Run history" title="Run history" onClick={() => setPanel({kind:'history'})}/>
      {activeRun ? <Button size="sm" variant="primary" icon={Play} onClick={() => inspect(activeRun.id)}>{activeRun.status === 'waiting' ? 'Review run' : 'View run'}</Button>
      : <Button size="sm" variant="primary" icon={Play} disabled={dirty || savedFlow.paused} title={dirty ? 'Save your changes to run' : savedFlow.paused ? 'Resume in Workflow actions' : 'Run workflow'} onClick={() => setPanel({kind:'run',revision:savedFlow.revision})}>{savedFlow.paused ? 'Workflow paused' : 'Run workflow'}</Button>}
      <Button size="sm" icon={MoreHorizontal} aria-label="Workflow actions" title="Workflow actions" onClick={() => setPanel({kind:'manage'})}/>
    </>}
  </>
  const reviewRequired = panel?.kind === 'changed' || (panel?.kind === 'run' && panel.revision !== savedFlow?.revision)
  const sidebar = panel && !missing && <section className="wf-side-content" aria-label={panel.stepId ? 'Test step' : panelNames[panel.kind]}>
    <header><h2>{panel.stepId ? 'Test step' : panelNames[panel.kind]}</h2>
      <Button size="sm" icon={X} aria-label="Close panel" onClick={() => setPanel(null)}/></header>
    {panel.kind === 'finish' ? <><p>The workflow returns the latest output from the steps that ran.</p>
      {savedFlow && <Button size="sm" icon={Clock3} onClick={() => setPanel({kind:'history'})}>View run history</Button>}</>
    : panel.kind === 'manage' && savedFlow ? <>
      <p className="[overflow-wrap:anywhere]">{savedFlow.steps.length} steps · {version}{savedFlow.paused ? ' · Paused' : ''}</p>
      {dirty ? <p>Save your edits to organize this workflow.</p> : <WorkflowOrganization workflow={savedFlow} workflows={workflows} onChanged={list.reload}/>}
      <Button size="sm" onClick={() => void leave(() => openDraft({name:('Copy of '+savedFlow.name).slice(0,100),steps:structuredClone(savedFlow.steps)}))}>Duplicate workflow</Button>
      <Button size="sm" disabled={dirty} onClick={() => setTransfer(savedFlow)}>Export workflow</Button>
      <Button size="sm" disabled={dirty} onClick={() => void remove(savedFlow)}>Delete workflow</Button>
    </> : savedFlow && (panel.kind === 'run' || panel.kind === 'changed' || panel.kind === 'trigger' || panel.kind === 'history') ?
      (dirty && panel.kind !== 'history' ? <p>Save your changes before configuring or running this workflow.</p> : <>
      {panel.kind === 'run' && !reviewRequired && <p className="[overflow-wrap:anywhere]">{version}</p>}
      {reviewRequired && <div className="space-y-2">
        <p role="status">This workflow changed. Review version {savedFlow.revision} before running it.</p>
        {savedFlow.paused ? <Button size="sm" onClick={() => setPanel({kind:'manage'})}>Manage paused workflow</Button>
          : (!panel.stepId || savedFlow.steps.some(step => step.id === panel.stepId)) &&
            <Button size="sm" onClick={() => setPanel({kind:'run',revision:savedFlow.revision,stepId:panel.stepId})}>Use version {savedFlow.revision}</Button>}
      </div>}
      {panel.kind !== 'changed' && <WorkflowRuns key={[savedFlow.id,panel.kind,panel.stepId,panel.runId].join(':')} workflow={savedFlow} changed={saved}
        panel={panel.kind} testStepId={panel.stepId} openRunId={panel.runId} inspect={inspect}
        reviewRequired={reviewRequired || !!list.error || list.loading}/>}
      </>)
    : <p>Start this workflow manually. Save it to test a run or enable incoming events.</p>}
  </section>

  return <div className="wf-workspace" aria-label="Workflows">
    {list.error && <p role="alert">{list.error} <Button size="sm" onClick={list.reload}>Retry</Button></p>}
    {!list.data && !list.error && <p role="status">Loading workflows…</p>}
    {list.data && (initial && !gallery ? <WorkflowEditor key={editorKey}
      workflowKey={editorKey} initial={initial} bots={bots} saved={saved} deleted={missing}
      close={() => {setEditing(undefined); setDraft(null); setPanel(null); showGallery(!current)}}
      result={result} viewResult={inspect} onDirtyChange={onDirtyChange} onInspectStep={() => setPanel(null)} toolbar={actions} sidebar={sidebar}
      onSelectEndpoint={node => setPanel({kind:node === 'input' ? 'trigger' : 'finish'})}
      testStep={id => setPanel({kind:'run',stepId:id,revision:savedFlow?.revision})}/>
    : missing && !gallery ? <div className="wf-library">
      <p role="alert">This workflow is no longer available. Choose another workflow or start a new one.</p>
      <Button className="mt-3" onClick={() => {
        select(undefined); setPinnedRun(undefined); setPanel(null); navigate({kind:'workflows'})
      }}>Back to workflows</Button>
    </div>
    : <div className="wf-library">
      <header><div><h1>Workflows</h1><p>Choose a starting point for your next workflow.</p></div>
        <div className="flex items-center gap-2">{current && <Button onClick={() => showGallery(false)}>Back to canvas</Button>}
        <Button icon={Upload} onClick={() => setTransfer('import')}>Import workflow</Button></div></header>
      <WorkflowGallery open={create}/>
    </div>)}
    {transfer && <WorkflowTransfer bots={bots} workflow={transfer === 'import' ? undefined : transfer}
      close={() => setTransfer(null)} review={value => {setTransfer(null); void leave(() => openDraft(value))}}/>}
  </div>
}
