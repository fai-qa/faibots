import { createHash } from 'node:crypto'
import type { SpacePage } from '@shared/project-content'
import type { PlatformStore } from '../store'
import { str, num } from '../store/db'

export function meetingPages(store: PlatformStore) {
  return {
    list(projectId: string): SpacePage[] {
      return store.db.prepare(`select p.*,a.name,v.sha256,d.reviewer from meeting_pages p
        join project_spaces s on s.id=p.space_id join artifact_revisions v on v.id=p.revision_id
        join artifacts a on a.id=v.artifact_id join review_decisions d on d.id=p.review_id
        where s.project_id=? order by p.created_at desc`).all(projectId).map(row => ({ id: str(row.id),
        spaceId: str(row.space_id), runId: '', name: str(row.name), revisionId: str(row.revision_id),
        sha256: str(row.sha256), reviewer: str(row.reviewer), createdAt: num(row.created_at) }))
    },
    read(projectId: string, pageId: string) {
      const row = store.db.prepare(`select p.body,v.sha256,v.provenance from meeting_pages p
        join project_spaces s on s.id=p.space_id join artifact_revisions v on v.id=p.revision_id
        join review_decisions d on d.id=p.review_id and d.artifact_revision_id=v.id and d.decision='accepted'
        where p.id=? and s.project_id=?`).get(pageId, projectId)
      if (!row) return undefined
      const body = str(row.body)
      if (createHash('sha256').update(body).digest('hex') !== row.sha256) throw new Error('Meeting Page integrity check failed.')
      const provenance = JSON.parse(str(row.provenance)) as { sources: { sourceId: string; sha256: string; name: string }[] }
      const sources = provenance.sources.map(ref => {
        const pin = store.projectContent.pin(projectId, ref.sourceId)
        store.projectContent.check(projectId, pin)
        if (pin.sha256 !== ref.sha256) throw new Error('The meeting transcript no longer matches the reviewed source.')
        return { name: ref.name, sha256: ref.sha256 }
      })
      return { body, sources }
    }
  }
}
