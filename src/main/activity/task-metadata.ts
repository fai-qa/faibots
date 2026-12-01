import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { PR_STATUSES, TASK_TAG_COLORS, type TaskMetadata, type TaskMetadataInvoke, type TaskPrReference, type TaskTag } from '@shared/task-metadata'
import { str, transaction, type Db } from '../store/db'

export { TASK_METADATA_SCHEMA } from './task-metadata-schema'
const id = z.string().min(1).max(256)
const scope = z.object({ key: z.string().min(1).max(512), botId: id.optional() })
type Handlers = { [C in keyof TaskMetadataInvoke]: (req: TaskMetadataInvoke[C]['req']) => TaskMetadataInvoke[C]['res'] }

function assertScope(db: Db, key: string, botId?: string) {
  const colon = key.indexOf(':'), kind = key.slice(0, colon), recordId = key.slice(colon + 1)
  if (colon < 0 || !recordId) throw new Error('Choose an existing activity record.')
  const queries: Record<string, string> = {
    work: 'select b.id bot_id,null peer_id from chief_work w left join bots b on b.is_primary=1 where w.id=?',
    turn: 'select bot_id,null peer_id from turns where id=?',
    action: 'select bot_id,null peer_id from actions where id=?',
    assignment: 'select child_id bot_id,caller_id peer_id from delegations where id=?',
    routine: 'select bot_id,null peer_id from routine_runs where id=?'
  }
  const query = Object.hasOwn(queries, kind) ? queries[kind] : undefined
  const row = query ? db.prepare(query).get(recordId) : undefined
  if (!row || (botId && row.bot_id !== botId && row.peer_id !== botId)) throw new Error('Activity record does not belong to this bot or no longer exists.')
}

export function taskMetadataHandlers(db: Db): Handlers {
  const tag = (row: Record<string, unknown>): TaskTag => ({ id: String(row.id), name: String(row.name), color: row.color as TaskTag['color'] })
  const metadata = (key: string, botId?: string): TaskMetadata => {
    assertScope(db, key, botId)
    const tags = db.prepare('select t.* from activity_tags t join activity_tag_links l on l.tag_id=t.id where l.activity_key=? order by t.name collate nocase,t.id').all(key).map(tag)
    const pullRequests: TaskPrReference[] = db.prepare('select * from activity_pr_refs where activity_key=? order by id').all(key).map(row => ({
      id: str(row.id), url: str(row.url), title: str(row.title), status: str(row.status) as TaskPrReference['status'],
      ...(typeof row.number === 'number' && { number: row.number })
    }))
    return { key, tags, pullRequests }
  }
  return {
    'activity:tags': () => db.prepare('select * from activity_tags order by name collate nocase,id').all().map(tag),
    'activity:save-tag': req => {
      const input = z.object({ id: id.optional(), name: z.string().trim().min(1).max(60), color: z.enum(TASK_TAG_COLORS) }).strict().parse(req)
      if (input.id && !db.prepare('select 1 from activity_tags where id=?').get(input.id)) throw new Error('Tag no longer exists.')
      if (!input.id && Number(db.prepare('select count(*) n from activity_tags').get()!.n) >= 100) throw new Error('Use up to 100 tags.')
      const clash = db.prepare('select id from activity_tags where name=? collate nocase and id<>?').get(input.name, input.id ?? '')
      if (clash) throw new Error('A tag with that name already exists.')
      const saved = { ...input, id: input.id ?? randomUUID() }
      db.prepare('insert into activity_tags values (?,?,?) on conflict(id) do update set name=excluded.name,color=excluded.color').run(saved.id, saved.name, saved.color)
      return saved
    },
    'activity:delete-tag': req => { const input = z.object({ id }).strict().parse(req); db.prepare('delete from activity_tags where id=?').run(input.id) },
    'activity:metadata': req => {
      const input = z.object({ keys: z.array(z.string().min(1).max(512)).max(500), botId: id.optional() }).strict().parse(req)
      return [...new Set(input.keys)].map(key => metadata(key, input.botId))
    },
    'activity:set-tags': req => {
      const input = scope.extend({ tagIds: z.array(id).max(20), expectedTagIds: z.array(id).max(20).optional() }).strict().parse(req)
      return transaction(db, () => {
        assertScope(db, input.key, input.botId)
        const currentIds = metadata(input.key, input.botId).tags.map(t => t.id).sort()
        if (!input.expectedTagIds || JSON.stringify([...new Set(input.expectedTagIds)].sort()) !== JSON.stringify(currentIds))
          throw new Error('Tags changed since they were opened. Reload the current tags and review your selection before replacing it.')
        const selected = [...new Set(input.tagIds)]
        for (const tagId of selected) if (!db.prepare('select 1 from activity_tags where id=?').get(tagId)) throw new Error('Tag no longer exists.')
        db.prepare('delete from activity_tag_links where activity_key=?').run(input.key)
        for (const tagId of selected) db.prepare('insert into activity_tag_links values (?,?)').run(input.key, tagId)
        return metadata(input.key, input.botId)
      })
    },
    'activity:change-tag': req => {
      const input = scope.extend({ tagId: id, selected: z.boolean() }).strict().parse(req)
      return transaction(db, () => {
        assertScope(db, input.key, input.botId)
        if (!db.prepare('select 1 from activity_tags where id=?').get(input.tagId)) throw new Error('This tag was deleted. Your other tags and draft reference are unchanged.')
        if (input.selected) {
          const current = metadata(input.key, input.botId).tags
          if (!current.some(tag => tag.id === input.tagId) && current.length >= 20) throw new Error('An activity can have up to 20 tags. Remove a tag before adding another.')
          db.prepare('insert into activity_tag_links values (?,?) on conflict do nothing').run(input.key, input.tagId)
        } else db.prepare('delete from activity_tag_links where activity_key=? and tag_id=?').run(input.key, input.tagId)
        return metadata(input.key, input.botId)
      })
    },
    'activity:save-pr': req => {
      const input = scope.extend({ reference: z.object({ id: id.optional(), url: z.string().max(2000), title: z.string().trim().max(200),
        number: z.number().int().min(1).max(999999999).optional(), status: z.enum(PR_STATUSES) }).strict() }).strict().parse(req)
      assertScope(db, input.key, input.botId)
      let url: URL
      try { url = new URL(input.reference.url) } catch { throw new Error('Enter a valid HTTPS pull request URL.') }
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Pull request links must use HTTPS without credentials.')
      if (input.reference.id && !db.prepare('select 1 from activity_pr_refs where id=? and activity_key=?').get(input.reference.id, input.key)) throw new Error('Pull request reference does not belong to this activity.')
      const duplicate = db.prepare('select id from activity_pr_refs where activity_key=? and url=? and id<>?').get(input.key, url.href, input.reference.id ?? '')
      if (duplicate) throw new Error('This pull request is already linked.')
      if (!input.reference.id && Number(db.prepare('select count(*) n from activity_pr_refs where activity_key=?').get(input.key)!.n) >= 10) throw new Error('Link up to 10 pull requests per activity.')
      const reference = input.reference
      db.prepare('insert into activity_pr_refs values (?,?,?,?,?,?) on conflict(id) do update set url=excluded.url,title=excluded.title,number=excluded.number,status=excluded.status')
        .run(reference.id ?? randomUUID(), input.key, url.href, reference.title, reference.number ?? null, reference.status)
      return metadata(input.key, input.botId)
    },
    'activity:delete-pr': req => {
      const input = scope.extend({ id }).strict().parse(req)
      assertScope(db, input.key, input.botId)
      db.prepare('delete from activity_pr_refs where id=? and activity_key=?').run(input.id, input.key)
      return metadata(input.key, input.botId)
    }
  }
}
