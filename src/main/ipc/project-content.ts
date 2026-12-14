import { meetingPages } from '../meetings/pages'
import type { ContentInvoke } from '@shared/project-content'
import type { Id } from '@shared/domain'
import type { Services } from '../contracts'
import type { PlatformStore } from '../store'
import { acceptedWorkPages } from '../store/accepted-work-pages'
import { readPageEvidence } from '../store/page-evidence'
import { createSnapshotService } from '../attachments/snapshots'
import { prepareNoteReader, revisionText } from '../attachments/project-reads'

type Handlers = { [C in keyof ContentInvoke]: (req: ContentInvoke[C]['req']) =>
  C extends 'content:read-source' ? Promise<ContentInvoke[C]['res']> : ContentInvoke[C]['res'] }

// Project mutations commit before notification. A closing window must not make
// a successful save look like a failure or prevent other views from refreshing.
export function notifyProject(s: Services, projectId: Id) {
  try { s.bus.emit('journey:changed', { projectId }) }
  catch { console.warn('[projects] Saved changes. Could not notify the window.') }
}

export function projectContentHandlers(s: Services, store: PlatformStore): Handlers {
  const workPages = acceptedWorkPages(store, s)
  const changed = (projectId: Id) => notifyProject(s, projectId)
  const refreshGrants = (itemId: Id) => {
    for (const row of store.db.prepare('select project_id from library_access where item_id=?').all(itemId))
      changed(String(row.project_id))
  }
  const readPage = (projectId: Id, pageId: Id) => {
    const meeting = meetingPages(store).read(projectId, pageId)
    if (meeting) {
      const verified = readPageEvidence(store, s, projectId, pageId)
      return { body: verified.body, sources: verified.sources.map(({ name, sha256 }) => ({ name, sha256 })) }
    }
    const work = workPages.read(projectId, pageId)
    if (work) return work
    const page = store.projectContent.pages(projectId).find((p) => p.id === pageId)
    if (!page) throw new Error('Page not found in this project.')
    const run = store.journeyRuns.get(page.runId)
    const revision = run?.artifactId && store.artifacts.revisions(run.artifactId).find((r) => r.id === page.revisionId)
    if (!revision) throw new Error('Published revision not found.')
    const body = revisionText(store, projectId, revision, s.dataDir, s.attachments)
    return { body, sources: (revision.provenance.sources ?? []).map(({ name, sha256 }) => ({ name, sha256 })) }
  }
  return {
    'content:work-destinations': (req) => workPages.destinations(req),
    'content:save-work': (req) => {
      const page = workPages.save(req)
      changed(req.projectId)
      return page
    },
    'content:project': ({ projectId }) => {
      const content = store.projectContent.overview(projectId)
      return { ...content, pages: [...content.pages, ...workPages.list(projectId), ...meetingPages(store).list(projectId)].sort((a,b) => b.createdAt-a.createdAt) }
    },
    'content:select': ({ projectId, itemId, selected }) => {
      store.projectContent.select(projectId, itemId, selected)
      changed(projectId)
    },
    'content:restore': ({ projectId, itemId }) => {
      store.projectContent.restore(projectId, itemId)
      refreshGrants(itemId)
    },
    'content:revoke': ({ projectId, itemId, targetProjectId }) => {
      store.projectContent.revoke(projectId, itemId, targetProjectId)
      refreshGrants(itemId)
    },
    'content:share': ({ projectId, itemId, targetProjectId }) => {
      store.projectContent.share(projectId, itemId, targetProjectId)
      changed(targetProjectId)
      changed(projectId)
    },
    'content:revise': ({ projectId, itemId, path, expectedSourceId, reviewedProjects }) => {
      const item = store.projectContent.library(projectId).find(i => i.itemId === itemId)
      if (!item || item.ownerProjectId !== projectId || !item.readable)
        throw new Error('Only the owning project can revise an accessible source.')
      // Access follows the entire item, even for projects that have not selected
      // it for missions. Verify the full audience before copying anything.
      const reviewed = Array.isArray(reviewedProjects) ? new Set(reviewedProjects) : undefined
      if (item.source.id !== expectedSourceId || !reviewed || reviewed.size !== reviewedProjects.length ||
        reviewed.size !== item.sharedWith.length || item.sharedWith.some(id => !reviewed.has(id))) {
        throw new Error('The current revision or shared projects changed. Review the source again before adding a file.')
      }
      createSnapshotService({
        attachments: s.attachments,
        projects: store.projects,
        projectSources: store.projectSources
      }).attach(projectId, [path], itemId)
      for (const id of [projectId, ...item.sharedWith]) changed(id)
    },
    'content:read-source': async ({ projectId, sourceId }) => {
      const pin = store.projectContent.pin(projectId, sourceId)
      const read = await prepareNoteReader(store, projectId, [pin], s.dataDir, s.attachments)
      return { text: read(pin), sha256: pin.sha256 }
    },
    'content:read-page': ({ projectId, pageId }) => readPage(projectId, pageId),
    'content:rerun': ({ projectId, runId }) => ({ runId: s.missions.start(projectId, runId).id }),
    'content:evaluate': ({ projectId, runId }) => {
      const outcome = store.projectContent.reevaluate(projectId, runId, (candidateId) => {
        const page = store.projectContent.pages(projectId).find((p) => p.runId === candidateId)
        if (!page) throw new Error('No reviewed Page is available for these inputs.')
        readPage(projectId, page.id)
      })
      changed(projectId)
      return outcome
    }
  }
}
