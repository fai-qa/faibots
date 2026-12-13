import { randomUUID } from 'node:crypto'
import type { Db, Row } from '../store/db'
import { validateWorkflow, workflowFolder, type WorkflowOrganizationChange, type Workflow, type WorkflowDraft, type WorkflowRun, type WorkflowRunSummary } from '@shared/workflows'

function definition(row: Row): Workflow {
  return { id: String(row.id), name: String(row.name), revision: Number(row.revision), updatedAt: Number(row.updated_at), steps: JSON.parse(String(row.steps)),
    ...(row.folder ? { folder: String(row.folder) } : {}), ...(row.paused ? { paused: true } : {}),
    ...(row.webhook_token_hash ? { webhookEnabled: true } : {}) }
}

function summary(row: Row): WorkflowRunSummary {
  return { id: String(row.id), workflowId: String(row.workflow_id), name: String(row.name), revision: Number(row.revision),
    ...(row.via === 'webhook' ? { via: 'webhook' as const } : {}),
    ...(row.test_step ? { testStepId: String(row.test_step) } : {}),
    status: row.status as WorkflowRunSummary['status'], startedAt: Number(row.started_at), updatedAt: Number(row.updated_at) }
}

function snapshot(run: WorkflowRun): string {
  const { input, steps, receipts, cursor, output } = run
  return JSON.stringify({ input, steps, receipts, cursor, output, via: run.via, testStepId: run.testStepId })
}

const ACTIVE = "status in ('running','waiting','cancelling')"

export function workflowRepository(db: Db) {
  const get = (id: string): Workflow => {
    const row = db.prepare('select * from workflows where id=?').get(id)
    if (!row) throw new Error('Workflow no longer exists.')
    return definition(row)
  }
  const run = (id: string): WorkflowRun => {
    const row = db.prepare('select * from workflow_runs where id=?').get(id)
    if (!row) throw new Error('Run no longer exists.')
    return { ...summary(row), ...JSON.parse(String(row.snapshot)) }
  }
  const active = (id: string) => !!db.prepare(`select id from workflow_runs where workflow_id=? and ${ACTIVE}`).get(id)
  return {
    get, run, active,
    list: () => db.prepare('select * from workflows order by updated_at desc, id').all().map(definition),
    save(draft: WorkflowDraft): Workflow {
      const value = validateWorkflow(draft)
      const id = draft.id ?? randomUUID()
      const now = Date.now()
      if (draft.id !== undefined) {
        const result = db.prepare('update workflows set name=?, steps=?, revision=revision+1, updated_at=? where id=? and revision=?')
          .run(value.name, JSON.stringify(value.steps), now, id, draft.revision ?? -1)
        if (!result.changes) throw new Error('The workflow changed. Reopen it before saving.')
      } else {
        if (Number(db.prepare('select count(*) as n from workflows').get()?.n) >= 100) throw new Error('This workspace already has 100 workflows.')
        db.prepare('insert into workflows(id,name,steps,revision,updated_at) values (?,?,?,1,?)').run(id, value.name, JSON.stringify(value.steps), now)
      }
      return get(id)
    },
    organize(change: WorkflowOrganizationChange): Workflow {
      if (!change || !Number.isInteger(change.revision) || typeof change.id !== 'string') throw new Error('Invalid workflow selection.')
      const args = [Date.now(), change.id, change.revision] as const
      let changed
      if (change.action === 'move') {
        changed = db.prepare('update workflows set folder=?,updated_at=?,revision=revision+1 where id=? and revision=?')
          .run(workflowFolder(change.folder), ...args)
      } else if (change.action === 'pause' || change.action === 'resume') {
        changed = db.prepare('update workflows set paused=?,updated_at=?,revision=revision+1 where id=? and revision=?')
          .run(Number(change.action === 'pause'), ...args)
      } else throw new Error('Invalid workflow action.')
      if (!changed.changes) throw new Error('The workflow changed. Reopen it before organizing it.')
      return get(change.id)
    },
    remove(id: string, revision: number) {
      if (active(id)) throw new Error('Finish or stop the active run first.')
      if (!db.prepare('delete from workflows where id=? and revision=?').run(id, revision).changes) throw new Error('The workflow changed. Reopen it before deleting.')
    },
    recent: (id: string) => db.prepare("select id,workflow_id,name,revision,status,started_at,updated_at,json_extract(snapshot,'$.testStepId') as test_step,json_extract(snapshot,'$.via') as via from workflow_runs where workflow_id=? order by started_at desc,rowid desc limit 30").all(id).map(summary),
    interrupted: () => db.prepare("select id from workflow_runs where status in ('running','cancelling')").all().map(row => run(String(row.id))),
    start(workflow: Workflow, input: string, event?: { eventHash: string; payloadHash: string }, testStepId?: string): WorkflowRun {
      if (workflow.paused) throw new Error('Resume the workflow before starting another run.')
      if (active(workflow.id)) throw new Error('This workflow already has an active run.')
      const now = Date.now()
      const run: WorkflowRun = { id: randomUUID(), workflowId: workflow.id, revision: workflow.revision, name: workflow.name, startedAt: now, updatedAt: now,
        status: 'running', cursor: 0, input, steps: workflow.steps, receipts: workflow.steps.map(() => ({ status: 'pending' })), output: input,
        ...(testStepId && { testStepId }), ...(event && { via: 'webhook' as const }) }
      db.exec('begin immediate')
      try {
        db.prepare('insert into workflow_runs(id,workflow_id,name,revision,status,started_at,updated_at,snapshot) values (?,?,?,?,?,?,?,?)')
          .run(run.id, workflow.id, run.name, run.revision, run.status, now, now, snapshot(run))
        if (event) {
          db.prepare('insert into workflow_webhook_events(workflow_id,event_hash,payload_hash,run_id,received_at) values (?,?,?,?,?)')
            .run(workflow.id, event.eventHash, event.payloadHash, run.id, now)
        }
        db.prepare('delete from workflow_runs where workflow_id=? and id not in (select id from workflow_runs where workflow_id=? order by started_at desc,rowid desc limit 30)').run(workflow.id, workflow.id)
        db.exec('commit')
      } catch (error) { db.exec('rollback'); throw error }
      return run
    },
    persist(run: WorkflowRun) {
      run.updatedAt = Date.now()
      db.prepare('update workflow_runs set status=?,updated_at=?,snapshot=? where id=?').run(run.status, run.updatedAt, snapshot(run), run.id)
    }
  }
}
