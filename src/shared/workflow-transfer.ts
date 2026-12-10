import { validateWorkflow, type WorkflowDraft } from './workflows'

export const WORKFLOW_FILE_MAX = 512 * 1024
type BotIdentity = { id: string; handle: string }

export function encodeWorkflow(draft: WorkflowDraft, bots: BotIdentity[]): string {
  const { name, steps } = validateWorkflow(draft)
  const index = new Map(steps.map((step, i) => [step.id, 'step-' + (i+1)]))
  const portable = steps.map(step => {
    const base = { id:index.get(step.id)!, kind:step.kind, name:step.name }
    if (step.kind === 'review') return base
    if (step.kind === 'condition') return { ...base, contains:step.contains, otherwise:step.otherwise ? index.get(step.otherwise) : null }
    return { ...base, botHandle:bots.find(bot => bot.id === step.botId)?.handle ?? '', prompt:step.prompt,
      ...(step.source && {source:step.source === 'input' ? 'input' : {stepId:index.get(step.source.stepId)}}) }
  })
  return JSON.stringify({format:'faibots-workflow', version:1, name, steps:portable},null,2)
}

export function decodeWorkflow(text: string, bots: BotIdentity[]): WorkflowDraft {
  if (typeof text !== 'string' || text.length > WORKFLOW_FILE_MAX) throw new Error('Choose a workflow JSON file under 512 KB.')
  let value
  try { value = JSON.parse(text) } catch { throw new Error('This file does not contain valid JSON.') }
  if (value?.format !== 'faibots-workflow' || value.version !== 1 || !Array.isArray(value.steps)) throw new Error('Choose a faibots workflow file, version 1.')
  // Never carry workspace IDs or run state across an import. Tasks without a local handle stay unassigned.
  const known = new Map(bots.map(bot => [bot.handle, bot.id]))
  const steps = value.steps.map((step: {kind?: unknown; botHandle?: unknown} | null) =>
    step?.kind === 'task' ? {...step, botId:typeof step.botHandle === 'string' && known.get(step.botHandle) || 'unassigned'} : step)
  const draft = validateWorkflow({name:value.name, steps})
  return {...draft, steps:draft.steps.map(step => step.kind==='task' && step.botId === 'unassigned' ? {...step, botId:''} : step)}
}
