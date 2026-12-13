import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Bot as BotIcon, ChevronRight, Cable, GitBranch, Play, Search, ShieldCheck, Trash2, X } from 'lucide-react'
import type { Bot } from '@shared/domain'
import { availabilityIssue, botInactive } from '@shared/bot-availability'
import type { StepReceipt, WorkflowRun, WorkflowStep } from '@shared/workflows'
import { Field, Select, TextArea, TextInput } from '../ui/Field'
import { Button, IconButton } from '../ui/Button'
import { WorkflowStepTools } from './WorkflowStepTools'
import type { AddStepKind } from './workflow-editing'

export const workflowStepChoices = [
  { kind: 'task', title: 'Ask a bot', detail: 'Give a bot a task and pass on its answer.', icon: BotIcon, group: 'Actions' },
  { kind: 'app', title: 'Use an app', detail: 'Run a tool from a connected app.', icon: Cable, group: 'Actions' },
  { kind: 'review', title: 'Request approval', detail: 'Pause until someone reviews the result.', icon: ShieldCheck, group: 'Flow control' },
  { kind: 'condition', title: 'Condition', detail: 'Take a different path based on the result.', icon: GitBranch, group: 'Flow control' }
] as const

export function WorkflowAddStep({ after, otherwise, add, close }: { after?: string; otherwise?: boolean; add: (kind: AddStepKind) => void; close: () => void }) {
  const [query, setQuery] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const results = workflowStepChoices.filter(choice => (choice.title + ' ' + choice.detail + ' ' + choice.group).toLowerCase().includes(query.trim().toLowerCase()))
  return <aside className="wf-side" aria-label="Choose a step" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
    <div className="wf-side-heading"><div><h3>Add a step</h3><p>{after ? (otherwise ? 'No-match path from ' : 'After ') + after : 'At the start of the workflow'}</p></div>
      <IconButton label="Close step picker" icon={X} onClick={close} /></div>
    <div className="wf-side-scroll"><label className="wf-search"><Search size={15}/><input autoFocus aria-label="Search steps" placeholder="Search steps…" value={query}
      onChange={e => setQuery(e.target.value)} onKeyDown={e => {
        if (e.key === 'ArrowDown') { e.preventDefault(); list.current?.querySelector('button')?.focus() }
        if (e.key === 'Enter' && results.length === 1) { e.preventDefault(); add(results[0]!.kind) }
      }} /></label>
      <div ref={list} onKeyDown={e => {
        if (!['ArrowDown','ArrowUp'].includes(e.key)) return
        const items = Array.from(list.current?.querySelectorAll('button') ?? [])
        const pos = items.indexOf(e.target as HTMLButtonElement)
        if (pos < 0) return
        e.preventDefault()
        items[(pos + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
      }}>{(['Actions','Flow control'] as const).map(group => {
        const groupItems = results.filter(choice => choice.group === group)
        return groupItems.length ? <section key={group} className="wf-choices"><h4>{group}</h4>
          {groupItems.map(({ kind, title, detail, icon: Icon }) => <button key={kind} aria-label={title} type="button" className="wf-choice" onClick={() => add(kind)}>
            <span className={'wf-choice-icon wf-choice-' + kind}><Icon size={17}/></span><span><strong>{title}</strong><small>{detail}</small></span><ChevronRight size={14}/></button>)}</section> : null
      })}</div>{!results.length && <p className="wf-hint" role="status">No matching steps. Try “app” or “approval”.</p>}
    </div></aside>
}

interface StepPanelProps {
  step: WorkflowStep
  steps: WorkflowStep[]
  bots: Bot[]
  update: (step: WorkflowStep) => void
  close: () => void
  move: (delta: number) => void
  remove: () => void
  testStep?: (id: string) => void
  receipt?: StepReceipt
  result?: WorkflowRun
  viewResult?: (id: string) => void
  manageApps: () => void
}

function StepResult({ receipt, result, viewResult }: { receipt: StepReceipt; result: WorkflowRun; viewResult?: (id: string) => void }) {
  const type = result.testStepId ? 'Step test' : 'Workflow run'
  const date = new Date(receipt.endedAt ?? receipt.startedAt ?? result.startedAt)
  const status = receipt.status === 'waiting' ? 'Awaiting approval' : receipt.status === 'done' ? 'Completed' : receipt.status
  const output = receipt.output
  return <section aria-label="Step result" className="wf-node-result" data-status={receipt.status}>
    <header><strong>{type}</strong><span role="status">{status}</span></header>
    <time dateTime={date.toISOString()} title={date.toLocaleString()}>{date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
    {receipt.detail && <p>{receipt.detail}</p>}
    {output !== undefined && (output.length > 240 || output.split('\n').length > 3 ?
      <details><summary>Show step output</summary><p>{output}</p></details> : <p>{output || 'This step returned an empty result.'}</p>)}
    {receipt.clipped && <p>The stored output is shortened. Open the run for details.</p>}
    {viewResult && <button type="button" onClick={() => viewResult(result.id)}>View run<ChevronRight size={13}/></button>}
  </section>
}

export function WorkflowStepPanel({ step, steps, bots, update, close, move, remove, testStep, receipt, result, viewResult, manageApps }: StepPanelProps) {
  const index = steps.findIndex(item => item.id === step.id)
  const appAction = step.kind === 'task' && !!step.requiredTool
  const kind = appAction ? 'app' : step.kind
  const choice = workflowStepChoices.find(item => item.kind === kind)!
  const Icon = choice.icon
  const bot = step.kind === 'task' ? bots.find(item => item.id === step.botId) : undefined
  const later = steps.slice(index + 1)
  const routeLabel = step.kind === 'condition' ? 'On match go to' : 'Continue to'
  const routePicker = <Field label={routeLabel}><Select aria-label={routeLabel}
    value={step.next === undefined ? 'order' : step.next === null ? 'finish' : 'step:' + step.next}
    onChange={e => {
      const value = e.target.value
      update({ ...step, next: value === 'order' ? undefined : value === 'finish' ? null : value.slice(5) })
    }}>
    <option value="order">In order · {later[0]?.name || 'Finish workflow'}</option>
    <option value="finish">Finish workflow</option>
    {later.map(item => <option key={item.id} value={'step:' + item.id}>{item.name}</option>)}
  </Select></Field>
  return <aside className="wf-side" aria-label="Step settings" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
    <div className="wf-side-heading"><span className={'wf-choice-icon wf-choice-' + kind}><Icon size={18}/></span>
      <div><h3>{choice.title}</h3><p>Step {index + 1} of {steps.length}</p></div>
      <IconButton label="Close step settings" icon={X} onClick={close}/></div>
    <div className="wf-side-scroll wf-fields">
      {receipt && result && <StepResult receipt={receipt} result={result} viewResult={viewResult}/>}
      <Field label="Step name"><TextInput aria-label="Step name" autoFocus maxLength={100} value={step.name} onChange={e => update({ ...step, name: e.target.value })}/></Field>
      {step.kind === 'task' && <>
        <Field label="Assigned bot"><Select aria-label="Assigned bot" value={step.botId} onChange={e => update({ ...step, botId: e.target.value })}>
          {!bot && <option value={step.botId}>{bots.length ? 'Choose a bot' : 'No bots available'}</option>}
          {bots.map(item => <option key={item.id} value={item.id} disabled={botInactive(item)}>
            {item.name} · @{item.handle}{botInactive(item) ? ' · ' + item.availability : ''}
          </option>)}</Select></Field>
        {bot && botInactive(bot) && <p className="wf-hint">{availabilityIssue(bot)}</p>}
        {bot && !botInactive(bot) && appAction && <WorkflowStepTools key={bot.id} bot={bot} prompt={step.prompt} add={prompt => update({ ...step, prompt })} required={step.requiredTool} actionMode manageApps={manageApps}
          bind={requiredTool => {
            const name = requiredTool && step.name === 'App action' ? requiredTool.name.replace(/[_-]+/g, ' ').slice(0, 100) : step.name
            const prompt = requiredTool && !step.prompt.trim() ? 'Use the connected action with the incoming details and return its result.' : step.prompt
            update({ ...step, name, prompt, requiredTool })
          }} />}
        <Field label="Instructions"><TextArea aria-label="Instructions" rows={4} maxLength={8000} value={step.prompt} placeholder="What should the bot do with its input?" onChange={e => update({ ...step, prompt: e.target.value })}/></Field>
        {!bots.length && <p className="wf-hint">Create a bot in Bots to run this task.</p>}
      </>}
      {step.kind === 'review' && <p className="wf-review-note"><ShieldCheck size={17}/>The run pauses here. A reviewer can approve the latest result or stop the workflow.</p>}
      {step.kind === 'condition' && <><Field label="If the result contains" hint="Uppercase and lowercase letters match.">
        <TextInput aria-label="If the result contains" value={step.contains} maxLength={250} placeholder="e.g. needs review" onChange={e => update({ ...step, contains: e.target.value })}/></Field>
        {routePicker}
        <Field label="Otherwise go to"><Select aria-label="Otherwise go to" value={step.otherwise ?? ''} onChange={e => update({ ...step, otherwise: e.target.value || null })}>
          <option value="">Finish workflow</option>{later.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field></>}
      {step.kind === 'review' && <details className="wf-advanced" open={step.next !== undefined ? true : undefined}><summary>After approval</summary><div>{routePicker}</div></details>}
      {step.kind === 'task' && <details className="wf-advanced" open={step.source || step.next !== undefined ? true : undefined}><summary>Input, tools &amp; routing</summary><div className="wf-fields">
        <Field label="Input source"><Select aria-label="Input source" value={typeof step.source === 'object' ? 'step:' + step.source.stepId : step.source ?? 'previous'} onChange={e => {
          const value = e.target.value
          update({ ...step, source: value === 'previous' ? undefined : value === 'input' ? 'input' : { stepId: value.slice(5) } })
        }}><option value="previous">{index ? 'Previous result' : 'Run input'}</option><option value="input">Original run input</option>
          {steps.slice(0, index).filter(item => item.kind === 'task').map(item => <option key={item.id} value={'step:' + item.id}>{item.name}</option>)}</Select></Field>
        {routePicker}
        {bot && !botInactive(bot) && !appAction && <WorkflowStepTools key={bot.id} bot={bot} prompt={step.prompt} add={prompt => update({ ...step, prompt })} manageApps={manageApps}
          bind={requiredTool => update({ ...step, requiredTool })}/>}</div></details>}
      <div className="wf-step-actions"><div><IconButton size="sm" label="Move step earlier" disabled={index === 0} icon={ArrowUp} onClick={() => move(-1)}/>
        <IconButton size="sm" label="Move step later" disabled={index === steps.length - 1} icon={ArrowDown} onClick={() => move(1)}/>
        <IconButton size="sm" label="Remove step" tone="danger" icon={Trash2} onClick={remove}/></div>
        {testStep && <Button size="sm" icon={Play} onClick={() => testStep(step.id)}>Test step</Button>}</div>
    </div></aside>
}
