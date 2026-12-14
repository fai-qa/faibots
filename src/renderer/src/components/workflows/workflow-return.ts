import type { WorkflowDraft } from '@shared/workflows'
import type { WorkflowPortOrigin } from './workflow-canvas-model'
import { useData } from '../../store/data'

interface WorkflowRoute { workflowId?: string; runId?: string }

export interface WorkflowReturn {
  initial: WorkflowDraft
  draft: WorkflowDraft
  key: string
  stepId?: string
  insertIndex?: number
  insertOrigin?: WorkflowPortOrigin
}

const drafts = new Map<string, { value: WorkflowReturn; origin: WorkflowRoute }>()
let profile: string | undefined

function currentDrafts() {
  const current = useData.getState().appInfo?.dataDir
  if (profile !== current) {
    drafts.clear()
    profile = current
  }
  return drafts
}

/** Keep edits in this renderer while a user visits another module or opens a review. */
export function rememberWorkflowReturn(value: WorkflowReturn, origin: WorkflowRoute = {}) {
  const local = currentDrafts()
  local.delete(value.key)
  local.set(value.key, { value, origin })
}
export function clearWorkflowReturn(key?: string, submitted?: WorkflowDraft) {
  if (key === undefined) drafts.clear()
  else if (!submitted || currentDrafts().get(key)?.value.draft === submitted) currentDrafts().delete(key)
}

export function readWorkflowReturn(route?: WorkflowRoute): WorkflowReturn | undefined {
  const local = Array.from(currentDrafts().values())
  if (!route?.workflowId) return local.at(-1)?.value
  return local.find(entry => entry.value.initial.id === route.workflowId && (!route.runId || entry.origin.runId === route.runId))?.value
}

export function editorReturn(initial: WorkflowDraft) {
  for (const { value } of currentDrafts().values()) {
    if (initial.id ? value.initial.id === initial.id : value.initial === initial) return value
  }
}

export function hasWorkflowReturn(key: string) {
  return currentDrafts().has(key)
}
