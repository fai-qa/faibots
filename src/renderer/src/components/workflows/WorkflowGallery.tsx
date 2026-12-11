import { ArrowRight, Bot, Cable, GitBranch, Plus, UserCheck, Zap } from 'lucide-react'
import { WORKFLOW_TEMPLATES, type TemplateId, workflowTemplate } from './templates'
import './workflow-gallery.css'

const types = {
  input: { label: 'Start', icon: Zap }, task: { label: 'Bot', icon: Bot },
  app: { label: 'App', icon: Cable }, review: { label: 'Approval', icon: UserCheck },
  condition: { label: 'Condition', icon: GitBranch }
} as const

/** Draw the path defined by the executable template, including alternate and data routes. */
function Preview({ id }: { id: TemplateId }) {
  const { steps } = workflowTemplate(id, 'preview')
  const roles = ['input', ...steps.map(step => step.kind === 'task' && step.requiredTool ? 'app' : step.kind)] as (keyof typeof types)[]
  const position = (index: number) => 28 + index * 63
  const width = position(roles.length - 1) + 28
  return <span className="wf-gallery-diagram" aria-hidden="true">{id === 'blank' ?
    <svg className="wf-template-preview" viewBox="0 0 245 83"><rect className="wf-gallery-blank" x="101" y="17" width="42" height="42" rx="11"/>
      <Plus x="114" y="30" width="16" height="16" /></svg> :
    <svg className="wf-template-preview" viewBox={'0 0 '+width+' 83'}>
      <path className="wf-gallery-wire" d={'M28 39 H'+position(roles.length-1)}/>
      {steps.map((step, i) => {
        const source = step.kind === 'task' && step.source === 'input'
        const target = step.kind === 'condition' && step.otherwise ? steps.findIndex(next => next.id === step.otherwise) + 1 : 0
        if (!source && !target) return null
        const left = position(source ? 0 : i + 1), right = position(source ? i + 1 : target)
        return <path key={step.id} className={'wf-gallery-wire ' + (source ? 'wf-data-route' : 'wf-branch-route')}
          d={'M'+left+' 24 V16 Q'+left+' 12 '+(left+4)+' 12 H'+(right-4)+' Q'+right+' 12 '+right+' 16 V24'} />
      })}
      {roles.map((role, i) => {
        const { icon: Icon, label } = types[role]
        const x = position(i)
        return <g key={i} data-preview-role={role}><rect x={x-15} y="24" width="30" height="30" rx={role === 'review' ? 15 : 8}/>
          <Icon x={x-8} y="31" width="16" height="16" strokeWidth={1.8}/>
          <text x={x} y="71" textAnchor="middle">{label}</text></g>
      })}
    </svg>}</span>
}

export function WorkflowGallery({ open }: { open: (id: TemplateId) => void }) {
  return <section className="wf-gallery" aria-label="Workflow templates">
    <h2>Workflow templates</h2><div className="wf-template-grid">{WORKFLOW_TEMPLATES.map(template => {
      const delivery = template.id === 'delivery'
      return <button key={template.id} type="button" className={'wf-gallery-card' + (delivery ? ' wf-gallery-feature' : '')}
        onClick={() => open(template.id)} aria-label={template.action} aria-describedby={'wf-template-' + template.id}>
        <Preview id={template.id}/>
        <span className="wf-gallery-copy"><span className="wf-template-title">{template.name}{!delivery && <ArrowRight size={15} aria-hidden="true"/>}</span>
          <span className="wf-template-summary" id={'wf-template-' + template.id}>{template.description}</span>
          {delivery && <span className="wf-template-action">Choose delivery action<ArrowRight size={14} aria-hidden="true"/></span>}
        </span>
      </button>
    })}</div>
  </section>
}
