import { useState } from 'react'
import { ArrowDown, ArrowUp, Bot as BotIcon, GitBranch, ListChecks, Plus, Trash2 } from 'lucide-react'
import type { Bot } from '@shared/domain'
import { validateWorkflow, WORKFLOW_STEP_LIMIT, type Workflow, type WorkflowDraft, type WorkflowStep } from '@shared/workflows'
import { invoke } from '../../lib/bridge'
import { Dialog } from '../ui/Dialog'
import { Button, IconButton } from '../ui/Button'
import { Field, Select, TextArea, TextInput } from '../ui/Field'
import { WorkflowMap } from './WorkflowMap'

function botStep(botId: string, name = 'Bot task', prompt = ''): WorkflowStep {
  return { id: crypto.randomUUID(), kind: 'task', name, prompt, botId }
}
export function newWorkflow(botId: string): WorkflowDraft { return { name: '', steps: [botStep(botId)] } }

const STEP_LABELS = { task: 'Bot task', review: 'Review', condition: 'Condition' }

export function WorkflowEditor({ initial, bots, saved, close }: { initial: WorkflowDraft; bots: Bot[]; saved: (value: Workflow) => void; close: () => void }) {
  const [draft, setDraft] = useState(initial)
  const [selected, select] = useState(initial.steps[0]?.id)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const index = draft.steps.findIndex(item => item.id === selected)
  const step = draft.steps[index]
  function changeSteps(steps: WorkflowStep[]) { setDraft({ ...draft, steps }); setError('') }
  function update(next: WorkflowStep) { changeSteps(draft.steps.map(item => item.id === next.id ? next : item)) }
  function add(kind: WorkflowStep['kind']) {
    const id = crypto.randomUUID()
    const next: WorkflowStep = kind === 'task' ? botStep(bots[0]?.id ?? '') : kind === 'review' ? { id, kind, name: 'Review output' } :
      { id, kind, name: 'Check output', contains: '', otherwise: null }
    changeSteps([...draft.steps, next]); select(next.id)
  }
  function move(delta: number) {
    const items = [...draft.steps]
    const target = index + delta
    if (!step || target < 0 || target >= items.length) return
    items.splice(index, 1); items.splice(target, 0, step)
    changeSteps(items)
  }
  function remove() {
    if (!step) return
    const items = draft.steps.filter(item => item.id !== step.id)
    changeSteps(items); select(items[Math.min(index, items.length - 1)]?.id)
  }
  async function save() {
    setSaving(true); setError('')
    try { validateWorkflow(draft); saved(await invoke('workflows:save', draft)) }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); setSaving(false) }
  }
  return <Dialog width={840} title={draft.id ? 'Edit workflow' : 'New workflow'} onClose={() => { if (!saving) close() }}
    footer={<><Button onClick={close} disabled={saving}>Cancel</Button><Button variant="primary" disabled={saving} onClick={() => void save()}>Save workflow</Button></>}>
    <div className="space-y-4">
      <Field label="Workflow name"><TextInput data-autofocus maxLength={100} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="Monthly client review" /></Field>
      <WorkflowMap steps={draft.steps} select={select} />
      <div className="grid gap-4 sm:grid-cols-[minmax(145px,0.8fr)_minmax(0,1.8fr)]">
        <div className="space-y-1" aria-label="Workflow steps">{draft.steps.map((item, i) =>
          <button type="button" key={item.id} aria-current={selected === item.id ? 'step' : undefined}
            className={'flex w-full items-center gap-2 rounded-control px-2 py-2 text-left text-[12.5px] hover:bg-hover ' + (selected === item.id ? 'bg-active font-semibold text-fg' : 'text-fg-2')}
            onClick={() => select(item.id)}><span className="font-mono text-[11px] text-fg-3">{i + 1}</span><span className="truncate">{item.name || STEP_LABELS[item.kind]}</span></button>)}</div>
        {step && <div className="space-y-3 rounded-xl border border-line p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="text-[12px] font-semibold text-fg-2">{STEP_LABELS[step.kind]} · {index + 1} of {draft.steps.length}</span>
            <div className="flex"><IconButton size="sm" label="Move step earlier" icon={ArrowUp} disabled={index === 0} onClick={() => move(-1)} />
              <IconButton size="sm" label="Move step later" icon={ArrowDown} disabled={index >= draft.steps.length - 1} onClick={() => move(1)} />
              <IconButton size="sm" label="Remove step" icon={Trash2} disabled={draft.steps.length === 1} onClick={remove} /></div>
          </div>
          <Field label="Step name"><TextInput maxLength={100} value={step.name} onChange={event => update({ ...step, name: event.target.value })} /></Field>
          {step.kind === 'task' && <>
            <Field label="Assigned bot"><Select value={step.botId} onChange={event => update({ ...step, botId: event.target.value })}>
              {!bots.some(bot => bot.id === step.botId) && <option value={step.botId}>Choose a bot</option>}
              {bots.map(bot => <option value={bot.id} key={bot.id}>{bot.name}</option>)}</Select></Field>
            <Field label="Input source"><Select value={typeof step.source === 'object' ? 'task:'+step.source.stepId : step.source ?? 'previous'}
                onChange={event => { const value = event.target.value; update({ ...step, source: value === 'previous' ? undefined : value === 'input' ? 'input' : { stepId: value.slice(5) } }) }}>
              <option value="previous">{index ? 'Previous output' : 'Run input (first step)'}</option><option value="input">Original run input</option>
              {draft.steps.slice(0, index).filter(item => item.kind === 'task').map(item => <option key={item.id} value={'task:'+item.id}>{item.name}</option>)}</Select></Field>
            <Field label="Instructions"><TextArea rows={3} maxLength={8000} value={step.prompt} placeholder="What should this bot return?"
                onChange={event => update({ ...step, prompt: event.target.value })} /></Field>
          </>}
          {step.kind === 'review' && <p className="text-[12.5px] text-fg-3">The run pauses here. Review the latest output and choose whether to continue.</p>}
          {step.kind === 'condition' && <>
            <Field label="Continue if output contains" hint="Case-insensitive text match."><TextInput value={step.contains} maxLength={250} onChange={event => update({ ...step, contains: event.target.value })} /></Field>
            <Field label="Otherwise go to"><Select value={step.otherwise ?? ''} onChange={event => update({ ...step, otherwise: event.target.value || null })}><option value="">Finish workflow</option>
              {draft.steps.slice(index + 1).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>
          </>}
        </div>}
      </div>
      <div className="flex flex-wrap gap-2"><Button size="sm" icon={BotIcon} disabled={draft.steps.length >= WORKFLOW_STEP_LIMIT} onClick={() => add('task')}>Add bot step</Button>
        <Button size="sm" icon={ListChecks} disabled={draft.steps.length >= WORKFLOW_STEP_LIMIT} onClick={() => add('review')}>Add review</Button>
        <Button size="sm" icon={GitBranch} disabled={draft.steps.length >= WORKFLOW_STEP_LIMIT} onClick={() => add('condition')}>Add condition</Button></div>
      {error && <p role="alert" className="text-[13px] text-danger-fg">{error}</p>}
    </div>
  </Dialog>
}
