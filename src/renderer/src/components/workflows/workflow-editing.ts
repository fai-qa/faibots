import type { WorkflowDraft, WorkflowRun, WorkflowStep } from '@shared/workflows'
import type { WorkflowConnectionEdit, WorkflowPortOrigin } from './workflow-canvas-model'

export type AddStepKind = WorkflowStep['kind'] | 'app'

export function alignedReceipts(draft: WorkflowDraft, dirty: boolean, result?: WorkflowRun) {
  if (dirty || !draft.id || result?.workflowId !== draft.id || result.revision !== draft.revision) return undefined
  const byId = new Map(result.steps.map((step, i) => [step.id, result.receipts[i]]))
  return draft.steps.map(step => result.testStepId && result.testStepId !== step.id ? undefined : byId.get(step.id))
}

export function makeStep(kind: AddStepKind, botId: string, id: string): WorkflowStep {
  if (kind === 'review') return { id, kind, name: 'Request approval' }
  if (kind === 'condition') return { id, kind, name: 'Check the result', contains: '', otherwise: null }
  return { id, kind: 'task', botId, name: kind === 'app' ? 'App action' : 'Bot task', prompt: '',
    ...(kind === 'app' && { requiredTool: { connection: '', name: '' } }) }
}

function checkLinks(steps: WorkflowStep[]) {
  for (const [index, step] of steps.entries()) {
    if (step.next != null && !steps.slice(index + 1).some(item => item.id === step.next)) {
      throw new Error('Change the next step for “' + step.name + '” first. Choose a later step or Finish.')
    }
    if (step.kind === 'task' && typeof step.source === 'object') {
      const source = step.source.stepId
      if (!steps.slice(0, index).some(item => item.id === source && item.kind === 'task')) {
        throw new Error('Change the input of “' + step.name + '” first. It needs the output of an earlier bot step.')
      }
    }
    if (step.kind === 'condition' && step.otherwise && !steps.slice(index + 1).some(item => item.id === step.otherwise)) {
      throw new Error('Change the alternate path for “' + step.name + '” first. It must lead to a later step or Finish.')
    }
  }
  return steps
}

export function connectSteps(steps: WorkflowStep[], edit: WorkflowConnectionEdit): WorkflowStep[] {
  if (edit.kind === 'input') {
    if (!steps.some(step => step.id === edit.to && step.kind === 'task')) throw new Error('Choose a bot or app step to receive the input.')
    return checkLinks(steps.map(step => step.id === edit.to && step.kind === 'task' ? { ...step, source: edit.from } : step))
  }
  if (edit.kind === 'next') {
    if (!steps.some(step => step.id === edit.from)) throw new Error('Choose an existing step to connect.')
    return checkLinks(steps.map(step => step.id === edit.from ? { ...step, next: edit.to } : step))
  }
  if (!steps.some(step => step.id === edit.from && step.kind === 'condition')) throw new Error('Choose a condition to change its alternate path.')
  return checkLinks(steps.map(step => step.id === edit.from && step.kind === 'condition' ? { ...step, otherwise: edit.to } : step))
}

/** Split exactly the selected execution edge without rerouting unrelated branches. */
export function insertConnectedStep(steps: WorkflowStep[], origin: WorkflowPortOrigin, added: WorkflowStep) {
  if (steps.some(step => step.id === added.id)) throw new Error('This step already exists.')
  if (origin.stepId === undefined) {
    if (origin.kind !== 'next') throw new Error('Start from a condition to add an alternate path.')
    return checkLinks([added, ...steps])
  }
  const index = steps.findIndex(step => step.id === origin.stepId)
  const source = steps[index]
  if (!source) throw new Error('The starting step is no longer in the workflow.')
  const next = [...steps]
  if (origin.kind === 'next') {
    // Leave implicit order editable. Preserve an intentional jump, including an explicit Finish.
    if (source.next !== undefined) {
      next[index] = { ...source, next: added.id }
      added = { ...added, next: source.next }
    }
    next.splice(index + 1, 0, added)
    return checkLinks(next)
  }
  if (source.kind !== 'condition') throw new Error('Choose a condition to add an alternate path.')
  const destination = source.otherwise
  const insertion = destination === null ? steps.length : steps.findIndex(step => step.id === destination)
  if (insertion <= index) throw new Error('Choose a later step or Finish for the alternate path.')
  next[index] = { ...source, otherwise: added.id }
  // The physical neighbor may belong to Match or to a different branch. Preserve its old exit.
  const neighbor = next[insertion - 1]!
  if (neighbor.next === undefined) next[insertion - 1] = { ...neighbor, next: destination }
  next.splice(insertion, 0, added)
  return checkLinks(next)
}

export function moveStep(steps: WorkflowStep[], index: number, offset: number) {
  const target = index + offset
  if (!steps[index] || target < 0 || target >= steps.length) return steps
  const next = [...steps]
  next.splice(index, 1)
  next.splice(target, 0, steps[index])
  return checkLinks(next)
}

export function removeStep(steps: WorkflowStep[], id: string) {
  return checkLinks(steps.filter(step => step.id !== id))
}

export function incompleteStep(draft: WorkflowDraft, botIds: string[]) {
  for (const step of draft.steps) {
    let error: string | undefined
    if (!step.name.trim()) error = 'Give this step a name.'
    else if (step.kind === 'condition' && !step.contains.trim()) error = 'Enter the text this condition should look for.'
    else if (step.kind === 'task') {
      if (!botIds.includes(step.botId)) error = 'Choose an available bot to run this step.'
      else if (step.requiredTool && !step.requiredTool.name) error = 'Choose a connected app and an action for this step.'
      else if (!step.prompt.trim()) error = 'Tell the bot what to do in Instructions.'
    }
    if (error) return { id: step.id, error }
  }
}
