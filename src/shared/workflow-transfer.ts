import { validateWorkflow, type WorkflowDraft } from './workflows'

export const WORKFLOW_FILE_MAX = 512 * 1024
type BotIdentity = { id: string; handle: string }

export function encodeWorkflow(draft: WorkflowDraft, bots: BotIdentity[]): string {
  const { name, steps } = validateWorkflow(draft)
  const index = new Map(steps.map((step, i) => [step.id, 'step-' + (i+1)]))
  const portable = steps.map(step => {
    const base = { id:index.get(step.id)!, kind:step.kind, name:step.name,
      ...(step.next !== undefined && {next:step.next === null ? null : index.get(step.next)}) }
    if (step.kind === 'review') return base
    if (step.kind === 'condition') return { ...base, contains:step.contains, otherwise:step.otherwise ? index.get(step.otherwise) : null }
    return { ...base, botHandle:bots.find(bot => bot.id === step.botId)?.handle ?? '', prompt:step.prompt,
      ...(step.requiredTool && { requiredTool: {name:step.requiredTool.name,connection:step.requiredTool.connection} }),
      ...(step.source && {source:step.source === 'input' ? 'input' : {stepId:index.get(step.source.stepId)}}) }
  })
  const version = steps.some(step => step.next !== undefined) ? 3 : steps.some(step => step.kind === 'task' && step.requiredTool) ? 2 : 1
  return JSON.stringify({format:'faibots-workflow', version, name, steps:portable},null,2)
}

export function decodeWorkflow(text: string, bots: BotIdentity[]): WorkflowDraft {
  if (typeof text !== 'string' || text.length > WORKFLOW_FILE_MAX) throw new Error('Choose a workflow JSON file under 512 KB.')
  let value
  try { value = JSON.parse(text) } catch { throw new Error('This file does not contain valid JSON.') }
  if (value?.format !== 'faibots-workflow' || ![1,2,3].includes(value.version) || !Array.isArray(value.steps)) throw new Error('Choose a faibots workflow file, version 1, 2 or 3.')
  if (value.version < 3 && value.steps.some((step: {next?:unknown} | null) => step?.next !== undefined)) {
    throw new Error('Explicit next-step connections require a version 3 workflow file.')
  }
  // Never carry workspace IDs or run state across an import. Tasks without a local handle stay unassigned.
  const known = new Map(bots.map(bot => [bot.handle, bot.id]))
  const steps = value.steps.map((step: {kind?: unknown; botHandle?: unknown; requiredTool?: {name?: unknown;connection?: unknown} } | null) =>
    step?.kind === 'task' ? {...step, botId:typeof step.botHandle === 'string' && known.get(step.botHandle) || 'unassigned',
      ...(step.requiredTool !== undefined && { requiredTool: {name:step.requiredTool?.name, connection:step.requiredTool?.connection} }) } : step)
  const draft = validateWorkflow({name:value.name, steps})
  return {...draft, steps:draft.steps.map(step => step.kind==='task' && step.botId === 'unassigned' ? {...step, botId:''} : step)}
}
