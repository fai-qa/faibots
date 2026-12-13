import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Workflow, WorkflowInvokeMap, WorkflowRun } from '@shared/workflows'
import { WORKFLOW_TEXT_LIMIT } from '@shared/workflows'
import type { PlatformStore } from '../store'
import { WebhookError, WEBHOOK_RUNS_PER_HOUR } from '../routines/routines'

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const hour = 60 * 60 * 1000
type Request = WorkflowInvokeMap['workflows:webhook']['req']
type Delivery = { eventHash: string; payloadHash: string }

export function workflowWebhook(store: Pick<PlatformStore, 'settings' | 'db'>, get: (id: string) => Workflow,
  start: (flow: Workflow, input: string, delivery: Delivery) => WorkflowRun) {
  const db = store.db
  return {
    configure({ id, revision, action }: Request) {
      if (!['enable', 'rotate', 'disable'].includes(action)) throw new Error('Choose a valid trigger action.')
      const flow = get(id)
      if (flow.revision !== revision) throw new Error('The workflow changed. Reopen its trigger settings.')
      if ((action === 'enable') === !!flow.webhookEnabled) throw new Error('The trigger setting has changed. Refresh the workflow.')
      const token = action === 'disable' ? undefined : randomBytes(32).toString('base64url')
      const result = db.prepare('update workflows set webhook_token_hash=?,revision=revision+1,updated_at=? where id=? and revision=?')
        .run(token ? digest(token) : null, Date.now(), id, revision)
      if (!result.changes) throw new Error('The workflow changed. Reopen its trigger settings.')
      return { workflow: get(id), ...(token && { token }) }
    },
    deliver(id: string, token: string, payload: string, key: string) {
      const settings = store.settings.get()
      if (!settings.webhooks.enabled) throw new WebhookError(403, 'Local webhooks are turned off.')
      const row = db.prepare('select webhook_token_hash from workflows where id=?').get(id)
      const secret = row?.webhook_token_hash
      if (!token || typeof secret !== 'string' || !/^[0-9a-f]{64}$/.test(secret) || !timingSafeEqual(Buffer.from(digest(token)), Buffer.from(secret))) {
        throw new WebhookError(401, 'Wrong or missing workflow token.')
      }
      if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key)) throw new WebhookError(400, 'Send an Idempotency-Key of 1–128 letters, digits, dots, underscores, colons or hyphens.')
      if (payload.length > WORKFLOW_TEXT_LIMIT) throw new WebhookError(413, 'The event input exceeds the workflow input limit.')
      const now = Date.now()
      const eventHash = digest(key), payloadHash = digest(payload)
      db.prepare('delete from workflow_webhook_events where workflow_id=? and received_at<?').run(id, now - 24 * hour)
      const existing = db.prepare('select e.payload_hash,e.run_id,e.received_at,r.status from workflow_webhook_events e left join workflow_runs r on r.id=e.run_id where e.workflow_id=? and e.event_hash=?').get(id,eventHash)
      if (existing) {
        if (existing.payload_hash !== payloadHash) throw new WebhookError(409, 'This event key was already used with different input.')
        return { id: String(existing.run_id), startedAt: Number(existing.received_at), status: String(existing.status ?? 'previously-accepted') }
      }
      const flow = get(id)
      if (flow.paused || settings.background.routinesPaused) throw new WebhookError(409, 'Workflows or background runs are paused.')
      if (flow.steps.some(step => step.kind === 'task' && step.requiredTool && !step.requiredTool.binding)) {
        throw new WebhookError(409, 'Bind the required tools in the workflow editor before sending events.')
      }
      if (db.prepare("select 1 from workflow_runs where workflow_id=? and status in ('running','waiting','cancelling')").get(id)) {
        throw new WebhookError(409, 'The workflow has an active run. Retry this event when it finishes.')
      }
      const recent = db.prepare('select count(*) as n from workflow_webhook_events where workflow_id=? and received_at>?').get(id, now-hour)
      if (Number(recent?.n) >= WEBHOOK_RUNS_PER_HOUR) throw new WebhookError(429, 'Too many workflow events this hour.')
      return start(flow, payload, {eventHash,payloadHash})
    }
  }
}
