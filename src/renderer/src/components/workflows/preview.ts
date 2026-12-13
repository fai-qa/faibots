import { validateWorkflow, workflowFolder, type WorkflowOrganizationChange, type Workflow, type WorkflowDraft } from '@shared/workflows'

const records = new Map<string, Workflow>()
const desktopOnly = () => { throw new Error('Open the desktop app to run a workflow with your bots.') }

export const workflowPreviewHandlers = {
  'workflows:webhook': desktopOnly,
  'workflows:list': () => [...records.values()].sort((a, b) => b.updatedAt - a.updatedAt),
  'workflows:save': (draft: WorkflowDraft): Workflow => {
    const value = validateWorkflow(draft)
    const prior = draft.id ? records.get(draft.id) : undefined
    if (draft.id && (!prior || prior.revision !== draft.revision)) throw new Error('The workflow changed. Reopen it before saving.')
    const next = { ...prior, ...value, id: draft.id ?? crypto.randomUUID(), revision: (prior?.revision ?? 0) + 1, updatedAt: Date.now() }
    records.set(next.id, next)
    return next
  },
  'workflows:organize': (change: WorkflowOrganizationChange): Workflow => {
    const prior = records.get(change.id)
    if (!prior || prior.revision !== change.revision) throw new Error('The workflow changed. Reopen it before organizing it.')
    const next = { ...prior, revision: prior.revision + 1, updatedAt: Date.now() }
    if (change.action === 'move') next.folder = workflowFolder(change.folder) || undefined
    else next.paused = change.action === 'pause'
    records.set(next.id, next)
    return next
  },
  'workflows:delete': ({ id, revision }: { id: string; revision: number }) => {
    if (records.get(id)?.revision !== revision) throw new Error('The workflow changed. Reopen it before deleting.')
    records.delete(id)
  },
  'workflows:runs': () => [],
  'workflows:start': desktopOnly, 'workflows:review': desktopOnly, 'workflows:run': desktopOnly, 'workflows:cancel': desktopOnly
}
