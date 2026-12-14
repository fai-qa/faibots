import { z } from 'zod'
import { ACTIVITY_KINDS, ACTIVITY_STATUSES, type ActivityPage, type ActivityQuery, type ActivityRecord } from '@shared/activity'
import { num, optStr, str, type Db } from '../store/db'

const querySchema = z.object({
  botId: z.string().min(1).max(256).optional(), kind: z.enum(ACTIVITY_KINDS).optional(),
  status: z.enum(ACTIVITY_STATUSES).optional(), search: z.string().max(200).optional(),
  tagId: z.string().min(1).max(256).optional(),
  limit: z.number().int().min(1).max(100).default(50),
  before: z.object({ at: z.number().int().nonnegative(), key: z.string().min(1).max(512) }).optional()
}).strict()

// Read existing durable records. No runtime work or retry is dispatched by this query.
const recordsSql = `with records(kind,id,bot_id,peer_id,conversation_id,title,summary,state,updated_at) as (
  select 'work',w.id,(select id from bots where is_primary=1 limit 1),null,w.conversation_id,
    substr(w.objective,1,300),substr(case
      when w.state='needs_input' then w.question
      when w.state in ('review','accepted') then (case when w.partial then 'Partial result · ' else '' end)||w.result
      else '' end,1,800),w.state,w.updated_at from chief_work w
  union all
  select 'turn',t.id,t.bot_id,null,t.conversation_id,'Model turn · '||t.trigger,
    substr(coalesce(t.error,''),1,800),t.status,t.ended_at from turns t
  union all
  select 'action',a.id,a.bot_id,null,a.conversation_id,a.tool_name,'',a.state,a.updated_at from actions a
  union all
  select 'assignment',d.id,d.child_id,d.caller_id,p.conversation_id,
    'Assignment to '||coalesce(b.name,'deleted bot'),substr(q.text,1,800),d.state,d.updated_at
    from delegations d join entries p on p.id=d.parent_entry_id join entries q on q.id=d.question_id
    left join bots b on b.id=d.child_id
  union all
  select 'routine',r.id,r.bot_id,null,r.conversation_id,coalesce(s.name,'Routine run'),
    substr(coalesce(r.error,nullif(r.summary,''),''),1,800),r.status,coalesce(r.ended_at,r.started_at)
    from routine_runs r left join routines s on s.id=r.routine_id
), normalized as (
  select *,kind||':'||id as key,case
    when state in ('cancelled','denied') then 'cancelled'
    when state in ('unknown','reconciliation_required','error','failed','needs_input','review','skipped') then 'attention'
    when state in ('accepted','sent','pass','completed','answered','done') then 'completed'
    else 'active' end as status from records
)
select * from normalized where
  (? is null or bot_id=? or peer_id=?) and (? is null or kind=?) and (? is null or status=?)
  and (? is null or exists(select 1 from activity_tag_links l where l.activity_key=normalized.key and l.tag_id=?))
  and (?='' or instr(lower(title||' '||summary),lower(?))>0)
  and (? is null or updated_at<? or (updated_at=? and key<?))
order by updated_at desc,key desc limit ?`

export function listActivity(db: Db, input: ActivityQuery): ActivityPage {
  const q = querySchema.parse(input)
  const rows = db.prepare(recordsSql).all(q.botId ?? null, q.botId ?? null, q.botId ?? null,
    q.kind ?? null, q.kind ?? null, q.status ?? null, q.status ?? null, q.tagId ?? null, q.tagId ?? null, q.search?.trim() ?? '', q.search?.trim() ?? '',
    q.before?.at ?? null, q.before?.at ?? null, q.before?.at ?? null, q.before?.key ?? null, q.limit + 1)
  const records: ActivityRecord[] = rows.slice(0, q.limit).map(r => ({
    key: str(r.key), id: str(r.id), kind: str(r.kind) as ActivityRecord['kind'],
    botId: optStr(r.bot_id), conversationId: optStr(r.conversation_id),
    title: str(r.title), summary: str(r.summary), state: str(r.state),
    status: str(r.status) as ActivityRecord['status'], updatedAt: num(r.updated_at)
  }))
  const last = records.at(-1)
  return { records, ...(rows.length > q.limit && last && { before: { at: last.updatedAt, key: last.key } }) }
}
