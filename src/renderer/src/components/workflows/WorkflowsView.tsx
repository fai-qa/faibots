import { useState } from 'react'
import { GitBranch, LayoutGrid, MoreHorizontal, Pencil, Plus, Upload } from 'lucide-react'
import type { Workflow, WorkflowDraft } from '@shared/workflows'
import { useAsync } from '../../lib/hooks'
import { invoke } from '../../lib/bridge'
import { useData } from '../../store/data'
import { confirmDialog, toast } from '../../store/ui'
import { Button } from '../ui/Button'
import { newWorkflow, WorkflowEditor } from './WorkflowEditor'
import { WorkflowGallery } from './WorkflowGallery'
import { WorkflowTransfer } from './WorkflowTransfer'
import { WorkflowOrganization } from './WorkflowOrganization'
import { workflowTemplate, type TemplateId } from './templates'
import { WorkflowMap } from './WorkflowMap'
import { WorkflowRuns } from './WorkflowRuns'

export function WorkflowsView() {
  const bots = useData(s => s.bots)
  const list = useAsync(() => invoke('workflows:list', undefined), [])
  const [selected, select] = useState('')
  const [editing, edit] = useState<WorkflowDraft | null>(null)
  const [gallery, showGallery] = useState(false)
  const [transfer, setTransfer] = useState<'import' | Workflow | null>(null)
  const workflows = list.data ?? []
  const folders = [...new Set(workflows.map(item => item.folder ?? ''))].sort((a,b)=>a.localeCompare(b))
  const current = workflows.find(item => item.id === selected) ?? workflows[0]
  const bot = bots.find(item => item.isPrimary) ?? bots[0]
  function create(template: TemplateId) { edit(workflowTemplate(template, bot?.id ?? '')) }
  function saved(workflow: Workflow) {
    list.setData([workflow, ...workflows.filter(item => item.id !== workflow.id)]); select(workflow.id); edit(null); list.reload()
  }
  async function remove(workflow: Workflow) {
    if (!await confirmDialog({ title: 'Delete workflow?', body: `This removes “${workflow.name}” and its saved run history. Bot chats stay available.`, confirmLabel: 'Delete workflow', danger: true })) return
    try { await invoke('workflows:delete', { id: workflow.id, revision: workflow.revision }); select(''); list.reload() }
    catch (err) { toast(err instanceof Error ? err.message : String(err), 'error') }
  }
  return <div className="h-full min-w-0 flex-1 overflow-y-auto bg-pane">
    <div className="mx-auto max-w-[1180px] space-y-5 px-5 py-6 sm:px-8 sm:py-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-semibold tracking-tight text-fg">Workflows</h1>
          <p className="mt-1 text-[13px] text-fg-3">Run repeatable work across your bots and review each handoff.</p></div>
        <div className="flex flex-wrap gap-2"><Button icon={Upload} onClick={() => setTransfer('import')}>Import workflow</Button>
          <Button icon={Plus} variant="primary" onClick={() => edit(newWorkflow(bot?.id ?? ''))}>New workflow</Button></div>
      </header>
      {list.error && <p role="alert" className="text-[13px] text-danger-fg">{list.error} <Button size="sm" onClick={list.reload}>Retry</Button></p>}
      {!list.data && !list.error && <p className="text-[13px] text-fg-3" role="status">Loading workflows…</p>}
      {list.data && <div className="grid items-start gap-5 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Saved workflows" className="space-y-2"><h2 className="text-[13px] font-semibold text-fg-2">Saved workflows</h2>
          {folders.map(folder => <div key={folder} role="group" aria-label={folder || 'Unfiled'}>
            {(folder || folders.length > 1) && <h3 className="mb-1 mt-3 truncate px-2 text-[11px] font-semibold text-fg-3" title={folder}>{folder || 'Unfiled'}</h3>}
            {workflows.filter(item=>(item.folder ?? '')===folder).map(item => <button key={item.id} type="button" aria-current={item.id === current?.id ? 'true' : undefined}
            className={'block w-full break-words rounded-control px-3 py-2 text-left text-[13px] hover:bg-hover '+(item.id === current?.id ? 'bg-active font-semibold text-fg' : 'text-fg-2')}
            onClick={() => select(item.id)}>{item.name}{item.paused && <span className="ml-2 text-[11px] font-normal text-fg-3">Paused</span>}</button>)}
          </div>)}
          {!workflows.length && <p className="text-[12.5px] text-fg-3">No saved workflows yet.</p>}
          {current && <button type="button" className="flex w-full items-center gap-2 rounded-control border border-line-soft px-3 py-2 text-left text-[12.5px] text-fg-2 hover:bg-hover" onClick={() => showGallery(!gallery)} aria-expanded={gallery}>
            <LayoutGrid size={15} />Workflow templates</button>}
          <button type="button" className="flex w-full items-center gap-2 rounded-control border border-line-soft px-3 py-2 text-left text-[12.5px] text-fg-2 hover:bg-hover" onClick={() => create('brief')}>
            <GitBranch size={15} />Use brief template</button>
        </nav>
        <div className="min-w-0 space-y-4">{(!current || gallery) && <WorkflowGallery open={create} />}
        {current && <article className="min-w-0 rounded-xl border border-line-soft p-4 sm:p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="min-w-0"><h2 className="break-words text-lg font-semibold">{current.name}</h2>
              <p className="text-[12px] text-fg-3">{current.steps.length} {current.steps.length === 1 ? 'step' : 'steps'} · Version {current.revision}</p></div>
            <div className="flex gap-1"><Button size="sm" icon={Pencil} onClick={() => edit(current)}>Edit workflow</Button>
              <details className="wf-menu" onClick={e => { if ((e.target as Element).closest('button')) e.currentTarget.open = false }}
                onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false }}
                onKeyDown={e => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus() } }}>
                <summary aria-label="Workflow actions" title="Workflow actions"><MoreHorizontal size={17}/></summary>
                <div><button onClick={() => edit(current)}>Rename workflow</button>
                  <button onClick={() => edit({name:('Copy of '+current.name).slice(0,100),steps:structuredClone(current.steps)})}>Duplicate workflow</button>
                  <button onClick={() => setTransfer(current)}>Export workflow</button>
                  <button className="text-danger-fg" onClick={() => void remove(current)}>Delete workflow</button></div>
              </details></div>
          </div>
          <WorkflowMap steps={current.steps} />
          <WorkflowOrganization key={'organization:'+current.id} workflow={current} workflows={workflows} onChanged={list.reload} />
          <WorkflowRuns key={current.id} workflow={current} />
        </article>}</div>
      </div>}
    </div>
    {editing && <WorkflowEditor initial={editing} bots={bots} saved={saved} close={() => edit(null)} />}
    {transfer && <WorkflowTransfer bots={bots} workflow={transfer === 'import' ? undefined : transfer} close={() => setTransfer(null)}
      review={draft => { setTransfer(null); edit(draft) }} />}
  </div>
}
