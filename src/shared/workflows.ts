import type { Id } from './domain'

export const WORKFLOW_STEP_LIMIT = 16
export const WORKFLOW_TEXT_LIMIT = 16000
export interface WorkflowToolRequirement {
  connection: string
  name: string
  binding?: { serverId: string; toolKey: string }
}
export type WorkflowStep = { next?: Id | null } & (
  | { id: Id; kind: 'task'; name: string; botId: Id; prompt: string; source?: 'input' | { stepId: Id }; requiredTool?: WorkflowToolRequirement }
  | { id: Id; kind: 'review'; name: string }
  | { id: Id; kind: 'condition'; name: string; contains: string; otherwise: Id | null }
)

export interface Workflow {
  id: Id
  name: string
  revision: number
  steps: WorkflowStep[]
  updatedAt: number
  folder?: string
  paused?: boolean
  webhookEnabled?: boolean
}
export type WorkflowDraft = Pick<Workflow, 'name' | 'steps'> & { id?: Id; revision?: number }
export type RunState = 'running' | 'waiting' | 'cancelling' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
export type StepState = 'pending' | 'running' | 'waiting' | 'done' | 'skipped' | 'failed' | 'cancelled' | 'interrupted'

export interface StepReceipt {
  status: StepState
  output?: string
  clipped?: boolean
  detail?: string
  conversationId?: Id
  startedAt?: number
  endedAt?: number
  toolCalls?: { name: string; status: string; count: number }[]
}
export interface WorkflowRunSummary {
  testStepId?: Id
  via?: 'webhook'
  id: Id
  workflowId: Id
  name: string
  revision: number
  status: RunState
  startedAt: number
  updatedAt: number
}
export interface WorkflowRun extends WorkflowRunSummary {
  input: string
  steps: WorkflowStep[]
  receipts: StepReceipt[]
  cursor: number
  output: string
}

export type WorkflowOrganizationChange = { id: Id; revision: number } & (
  { action: 'move'; folder: string } | { action: 'pause' | 'resume' }
)

export function workflowFolder(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length > 64 || /[\u0000-\u001f\u007f]/u.test(value)) throw new Error('Use a folder name of up to 64 printable characters.')
  return value.trim()
}

export interface WorkflowInvokeMap {
  'workflows:webhook': { req: { id: Id; revision: number; action: 'enable' | 'rotate' | 'disable' }; res: { workflow: Workflow; token?: string } }
  'workflows:organize': { req: WorkflowOrganizationChange; res: Workflow }
  'workflows:list': { req: void; res: Workflow[] }
  'workflows:save': { req: WorkflowDraft; res: Workflow }
  'workflows:delete': { req: { id: Id; revision: number }; res: void }
  'workflows:start': { req: { id: Id; revision: number; input: string; stepId?: Id }; res: WorkflowRun }
  'workflows:runs': { req: { id: Id }; res: WorkflowRunSummary[] }
  'workflows:run': { req: { runId: Id }; res: WorkflowRun }
  'workflows:review': { req: { runId: Id; stepId: Id; approved: boolean }; res: WorkflowRun }
  'workflows:cancel': { req: { runId: Id }; res: WorkflowRun }
}
export const WORKFLOW_CHANNELS = [
  'workflows:list', 'workflows:save', 'workflows:organize', 'workflows:webhook', 'workflows:delete', 'workflows:start', 'workflows:runs',
  'workflows:run', 'workflows:review', 'workflows:cancel'
] as const satisfies readonly (keyof WorkflowInvokeMap)[]

export function workflowIsActive(status: RunState): boolean {
  return status === 'running' || status === 'waiting' || status === 'cancelling'
}

function textField(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`${label} must contain 1–${max} characters.`)
  }
  return value.trim()
}

/** Forward-only branches always terminate, including with repeated edits or trimmed IDs. */
export function validateWorkflow(draft: WorkflowDraft): Pick<Workflow, 'steps' | 'name'> {
  const name = textField(draft?.name, 'Workflow name', 100)
  if (!Array.isArray(draft.steps) || !draft.steps.length || draft.steps.length > WORKFLOW_STEP_LIMIT) {
    throw new Error(`Use between 1 and ${WORKFLOW_STEP_LIMIT} steps.`)
  }
  const ids = draft.steps.map(step => textField(step?.id, 'Step ID', 100))
  if (new Set(ids).size !== ids.length) throw new Error('Step IDs must be unique.')
  const steps = draft.steps.map((step, i): WorkflowStep => {
    const next = step.next == null ? step.next : textField(step.next, 'Next step', 100)
    if (typeof next === 'string' && ids.indexOf(next) <= i) throw new Error('Choose a later step or Finish for the next path.')
    const base = { id: ids[i]!, name: textField(step.name, 'Step name', 100), ...(next !== undefined && {next}) }
    if (step.kind === 'review') return { ...base, kind: 'review' }
    if (step.kind === 'condition') {
      const otherwise = step.otherwise === null ? null : textField(step.otherwise, 'Branch target', 100)
      if (otherwise && ids.indexOf(otherwise) <= i) throw new Error('Choose a later step or Finish for the alternate path.')
      return { ...base, kind: 'condition', contains: textField(step.contains, 'Text to match', 250), otherwise }
    }
    if (step.kind !== 'task') throw new Error('Unrecognized workflow step.')
    let source: 'input' | { stepId: Id } | undefined
    if (step.source === 'input') source = 'input'
    else if (step.source !== undefined) {
      const stepId = textField(step.source?.stepId, 'Input source', 100)
      const sourceIndex = ids.indexOf(stepId)
      if (sourceIndex < 0 || sourceIndex >= i || draft.steps[sourceIndex]?.kind !== 'task') throw new Error('Select an earlier bot output for this input.')
      source = { stepId }
    }
    let requiredTool: WorkflowToolRequirement | undefined
    if (step.requiredTool !== undefined) {
      const tool = step.requiredTool
      requiredTool = { name: textField(tool?.name, 'Required tool', 300), connection: textField(tool?.connection, 'Tool connection', 200) }
      if (tool.binding !== undefined) {
        const key = tool.binding?.toolKey
        if (typeof key !== 'string' || !/^mcp__[a-zA-Z0-9_-]{1,20}__[0-9a-f]{32}$/.test(key)) throw new Error('Choose a discovered tool to bind this step.')
        requiredTool.binding = { serverId: textField(tool.binding?.serverId, 'Connection ID', 100), toolKey: key }
      }
    }
    return { ...base, kind: 'task', botId: textField(step.botId, 'Bot', 100), prompt: textField(step.prompt, 'Task instructions', 8000),
      ...(source && { source }), ...(requiredTool && { requiredTool }) }
  })
  return { name, steps }
}
