import type { WorkflowRun } from '@shared/workflows'

/** Recover the input a step saw, using the definition captured when that run started. */
export function recordedInput(run: WorkflowRun, stepId?: string): string | undefined {
  if (run.testStepId) return run.testStepId === stepId ? run.input : undefined
  if (!stepId) return run.input
  const index = run.steps.findIndex(step => step.id === stepId)
  const step = run.steps[index]
  const receipt = run.receipts[index]
  if (!step || !receipt || receipt.status === 'pending' || receipt.status === 'skipped') return undefined
  if (step.kind === 'task' && step.source) {
    if (step.source === 'input') return run.input
    const sourceId = step.source.stepId
    const prior = run.receipts[run.steps.findIndex(item => item.id === sourceId)]
    return prior?.status === 'done' ? prior.output : undefined
  }
  for (let i = index - 1; i >= 0; i--) {
    const previous = run.receipts[i]
    if (previous?.status === 'done' && previous.output !== undefined) return previous.output
  }
  return run.input
}
