import { ArrowRight, Bot, GitBranch, LogIn, Plus, UserCheck } from 'lucide-react'
import { WORKFLOW_TEMPLATES, type TemplateId, workflowTemplate } from './templates'

/** Same step definitions power the preview and the editable template. */
function Preview({ id }: { id: TemplateId }) {
  const { steps } = workflowTemplate(id,'preview')
  const positions = [17,62,107,152]
  return <svg className="wf-template-preview" viewBox="0 0 170 64" aria-hidden="true">
    {id === 'blank' ? <g className="wf-preview-input"><rect x="70" y="18" width="30" height="28" rx="6" strokeDasharray="3 3" /><Plus x="78" y="24" width="15" height="15" /></g> : <>
      <path className="wf-preview-wire" d="M 17 39 H 152" />
      {steps.map((s, i) => {
        if (s.kind !== 'condition' && !(s.kind === 'task' && s.source === 'input')) return null
        const from = s.kind === 'task' ? 0 : i+1, to = s.kind === 'task' ? i+1 : steps.findIndex(t => t.id === s.otherwise)+1
        return <path key={s.id} className={'wf-preview-wire '+(s.kind==='task'?'wf-preview-data':'wf-preview-branch')} d={`M${positions[from]} 31 V12 H${positions[to]} V31`} />
      })}
      {([{kind:'input'},...steps]).map((s,i) => { const Icon = s.kind==='task'?Bot:s.kind==='review'?UserCheck:s.kind==='condition'?GitBranch:LogIn
        return <g key={i} className={'wf-preview-'+s.kind}><rect x={positions[i]!-12} y="27" width="24" height="24" rx={s.kind==='review'?12:6}/><Icon x={positions[i]!-7} y="32" width="14" height="14"/></g>
      })}
    </>}
  </svg>
}

export function WorkflowGallery({ open }: { open: (id: TemplateId) => void }) {
  return <section className="wf-gallery" aria-label="Workflow templates">
    <div className="mb-3"><h2 className="text-base font-semibold">Workflow templates</h2></div>
    <div className="wf-template-grid">{WORKFLOW_TEMPLATES.map(template =>
      <button key={template.id} type="button" onClick={() => open(template.id)} aria-label={template.action} title={template.action}>
        <Preview id={template.id} />
        <span className="wf-template-title">{template.name}<ArrowRight size={14} aria-hidden="true"/></span>
        <span className="wf-template-summary">{template.description}</span>
      </button>
    )}</div>
  </section>
}
