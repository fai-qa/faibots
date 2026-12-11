import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Clock3, FolderOpen, GitBranch, LayoutGrid, MoreHorizontal, Play, Plus, Upload, X } from 'lucide-react'
import type { Workflow, WorkflowDraft } from '@shared/workflows'
import { useAsync } from '../../lib/hooks'
import { invoke } from '../../lib/bridge'
import { useData } from '../../store/data'
import { confirmDialog, toast, useUi } from '../../store/ui'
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

type Panel = { kind: RunPanel | 'manage' | 'finish'; runId?: string; stepId?: string }
const panelNames = { run:'Run workflow', history:'Run history', trigger:'Start trigger', manage:'Workflow settings', finish:'Workflow result' }

export function WorkflowsView() {
  const bots = useData(s => s.bots)
  const route = useUi(s => s.route)
  const entry = route.kind === 'workflows' ? route : undefined
  const list = useAsync(() => invoke('workflows:list', undefined), [])
  const [returning] = useState(() => readWorkflowReturn(entry))
  const routeKey = JSON.stringify([entry?.workflowId, entry?.runId])
  const lastRoute = useRef(returning ? routeKey : '')
  const [selected, select] = useState(returning?.initial.id ?? entry?.workflowId ?? '')
  const [draft, setDraft] = useState<WorkflowDraft | null>(returning && !returning.initial.id ? returning.initial : null)
  const [draftKey, resetDraft] = useState(() => returning?.key ?? 'draft:'+crypto.randomUUID())
  const [dirty, setDirty] = useState(false)
  const [gallery, showGallery] = useState(false)
  const [panel, setPanel] = useState<Panel | null>(!returning && entry?.runId ? {kind:'history', runId:entry.runId} : null)
  const [transfer, setTransfer] = useState<'import' | Workflow | null>(null)
  const switcher = useRef<HTMLDetailsElement>(null)
  const workflows = list.data ?? []
  const folders = [...new Set(workflows.map(item => item.folder ?? ''))].sort()
  const current = workflows.find(item => item.id === selected) ?? workflows[0]
  const bot = bots.find(item => item.isPrimary) ?? bots[0]
  const initial = draft ?? current
  const savedFlow = draft ? undefined : current
  const [pinnedRun, setPinnedRun] = useState<{workflowId:string; runId:string}>()
  const selectedRun = pinnedRun?.workflowId === savedFlow?.id ? pinnedRun?.runId : undefined
  const { result, activeRun } = useWorkflowResult(gallery ? undefined : savedFlow?.id, selectedRun)

  useEffect(() => {
    if (lastRoute.current === routeKey) return
    lastRoute.current = routeKey
    if (!entry?.workflowId) return
    setPinnedRun(entry.runId ? {workflowId:entry.workflowId, runId:entry.runId} : undefined)
    select(entry.workflowId); setDraft(null); setDirty(false); showGallery(false)
    setPanel(entry.runId ? {kind:'history',runId:entry.runId} : null)
  }, [routeKey, entry?.workflowId, entry?.runId])

  function closeSwitcher() { if (switcher.current) switcher.current.open = false }
  async function leave(action: () => void) {
    closeSwitcher()
    if (dirty && !await confirmDialog({title:'Discard workflow changes?', body:'Your latest edits have not been saved.', confirmLabel:'Discard changes'})) return
    setDirty(false); setPanel(null); action()
  }
  function openDraft(value: WorkflowDraft) {
    setDraft(value); resetDraft('draft:'+crypto.randomUUID()); showGallery(false); setPanel(null)
  }
  function create(id: TemplateId) { void leave(() => openDraft(workflowTemplate(id, bot?.id ?? ''))) }
  function saved(workflow: Workflow) {
    list.setData([workflow, ...workflows.filter(item => item.id !== workflow.id)])
    select(workflow.id); setDirty(false); setDraft(null); showGallery(false); list.reload()
  }
  async function remove(workflow: Workflow) {
    if (!await confirmDialog({title:'Delete workflow?',body:`This removes “${workflow.name}” and its run history. Your bot chats stay available.`,confirmLabel:'Delete workflow',danger:true})) return
    try {
      await invoke('workflows:delete',{id:workflow.id,revision:workflow.revision})
      list.setData(workflows.filter(item => item.id !== workflow.id)); select(''); setPanel(null); list.reload()
    } catch (err) { toast(err instanceof Error ? err.message : String(err),'error') }
  }
  function inspect(runId: string) {
    if (savedFlow) setPinnedRun({workflowId:savedFlow.id,runId})
    setPanel({kind:'history',runId})
  }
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
            <GitBranch size={14}/>{item.name}{item.paused && <small>Paused</small>}</button>)}</div>)}
        <button onClick={() => create('blank')}><Plus size={15}/>New workflow</button>
        <button onClick={() => void leave(() => {setDraft(null); showGallery(true)})}><LayoutGrid size={15}/>Workflow templates</button>
        <button onClick={() => {closeSwitcher(); setTransfer('import')}}><Upload size={15}/>Import workflow</button>
      </nav>
    </details>
    {savedFlow && <>
      <Button size="sm" icon={Clock3} aria-label="Run history" title="Run history" onClick={() => setPanel({kind:'history'})}/>
      {activeRun ? <Button size="sm" variant="primary" icon={Play} onClick={() => inspect(activeRun.id)}>{activeRun.status === 'waiting' ? 'Review run' : 'View run'}</Button>
      : <Button size="sm" variant="primary" icon={Play} disabled={dirty || savedFlow.paused} title={dirty ? 'Save your changes to run' : savedFlow.paused ? 'Resume in Workflow actions' : 'Run workflow'} onClick={() => setPanel({kind:'run'})}>{savedFlow.paused ? 'Workflow paused' : 'Run workflow'}</Button>}
      <Button size="sm" icon={MoreHorizontal} aria-label="Workflow actions" title="Workflow actions" onClick={() => setPanel({kind:'manage'})}/>
    </>}
  </>
  const sidebar = panel && <section className="wf-side-content" aria-label={panel.stepId ? 'Test step' : panelNames[panel.kind]}>
    <header><h2>{panel.stepId ? 'Test step' : panelNames[panel.kind]}</h2>
      <Button size="sm" icon={X} aria-label="Close panel" onClick={() => setPanel(null)}/></header>
    {panel.kind === 'finish' ? <><p>The workflow returns the latest output from the steps that ran.</p>
      {savedFlow && <Button size="sm" icon={Clock3} onClick={() => setPanel({kind:'history'})}>View run history</Button>}</>
    : panel.kind === 'manage' && savedFlow ? <>
      <p>{savedFlow.steps.length} steps · Version {savedFlow.revision}{savedFlow.paused ? ' · Paused' : ''}</p>
      {dirty ? <p>Save your edits to organize this workflow.</p> : <WorkflowOrganization workflow={savedFlow} workflows={workflows} onChanged={list.reload}/>}
      <Button size="sm" onClick={() => void leave(() => openDraft({name:('Copy of '+savedFlow.name).slice(0,100),steps:structuredClone(savedFlow.steps)}))}>Duplicate workflow</Button>
      <Button size="sm" disabled={dirty} onClick={() => setTransfer(savedFlow)}>Export workflow</Button>
      <Button size="sm" disabled={dirty} onClick={() => void remove(savedFlow)}>Delete workflow</Button>
    </> : savedFlow && (panel.kind === 'run' || panel.kind === 'trigger' || panel.kind === 'history') ?
      (dirty && panel.kind !== 'history' ? <p>Save your changes before configuring or running this workflow.</p> :
      <WorkflowRuns key={[savedFlow.id,panel.kind,panel.stepId,panel.runId].join(':')} workflow={savedFlow} changed={saved}
        panel={panel.kind} testStepId={panel.stepId} openRunId={panel.runId} inspect={inspect}/>)
    : <p>Start this workflow manually. Save it to test a run or enable incoming events.</p>}
  </section>

  return <div className="wf-workspace" aria-label="Workflows">
    {list.error && <p role="alert">{list.error} <Button size="sm" onClick={list.reload}>Retry</Button></p>}
    {!list.data && !list.error && <p role="status">Loading workflows…</p>}
    {list.data && (initial && !gallery ? <WorkflowEditor key={draft ? draftKey : current!.id}
      workflowKey={draft ? draftKey : current!.id} initial={initial} bots={bots} saved={saved}
      close={() => {setDirty(false); setDraft(null); setPanel(null); showGallery(!current)}}
      result={result} viewResult={inspect} onDirtyChange={setDirty} onInspectStep={() => setPanel(null)} toolbar={actions} sidebar={sidebar}
      onSelectEndpoint={node => setPanel({kind:node === 'input' ? 'trigger' : 'finish'})}
      testStep={id => setPanel({kind:'run',stepId:id})}/>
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
