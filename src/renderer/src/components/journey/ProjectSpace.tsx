import { useState } from 'react'
import type { LibrarySource } from '@shared/project-content'
import { invoke } from '../../lib/bridge'
import { basename, plural } from '../../lib/format'
import { useAsync } from '../../lib/hooks'
import { useData } from '../../store/data'
import { confirmDialog } from '../../store/ui'
import { attempt, pickNoteFiles, reportError, run, saveProjectSources } from '../../store/actions'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Select } from '../ui/Field'
import { Markdown } from '../chat/Markdown'
import { AskFai } from './AskFai'

function SourcePreview({ projectId, sourceId }: { projectId: string; sourceId: string }) {
  const state = useAsync(() => invoke('content:read-source', { projectId, sourceId }), [projectId, sourceId])
  if (state.error) return <p role="alert">{state.error}</p>
  return state.data ? <pre className="selectable max-h-64 overflow-auto whitespace-pre-wrap">{state.data.text}</pre> : null
}

function LibraryRow({ projectId, item }: { projectId: string; item: LibrarySource }) {
  const projects = useData((s) => s.projects)
  const [target, setTarget] = useState('')
  const [sourceId, setSourceId] = useState('')
  const [revisionPath, review] = useState('')
  const [saving, setSaving] = useState(false)
  const input = { projectId, itemId: item.itemId }
  const owns = item.ownerProjectId === projectId
  const label = (id: string) => {
    const name = projects.find(p => p.id === id)?.name
    if (!name) return 'Project ' + id
    return projects.some(p => p.name === name && p.id !== id) ? name + ' · ' + id.slice(-8) : name
  }
  const saveRevision = async (path: string) => {
    setSaving(true)
    try {
      await saveProjectSources(projectId, () => invoke('content:revise', {
        ...input, path, expectedSourceId: item.source.id, reviewedProjects: item.sharedWith
      }))
    } catch (err) { reportError(err, 'Could not update the source.') }
    finally {
      setSaving(false)
      review('')
    }
  }
  const revise = async () => {
    const [path] = await pickNoteFiles(true)
    if (!path) return
    if (item.sharedWith.length) review(path)
    else await saveRevision(path)
  }
  const revoke = async () => {
    if (
      await confirmDialog({
        title: 'Revoke access to this source?',
        body: owns
          ? 'This also removes access for projects you shared it with. Pages that depend on this source will stop opening.'
          : 'This project will lose access to the source and Pages that depend on it.',
        confirmLabel: 'Revoke access',
        danger: true
      })
    )
      await run('content:revoke', input, 'Could not revoke access.')
  }
  return (
    <li className="space-y-2 border-t border-line-soft py-2">
      <label className="flex items-center gap-2 text-ui">
        <input
          type="checkbox"
          checked={item.selected && item.readable}
          disabled={!item.readable}
          aria-label={`Use ${item.source.name} in missions`}
          onChange={(e) => void run('content:select', { ...input, selected: e.target.checked })}
        />
        <bdi className="min-w-0 break-words">{item.source.name}</bdi>
        <span className="text-[12px] text-fg-3">
          Revision {item.revision}
          {!item.readable && ' · Access revoked'}
          {owns && item.sharedWith.length > 0 && ' · Shared with ' + plural(item.sharedWith.length, 'project')}
        </span>
      </label>
      {!item.readable && owns && (
        <Button size="sm" onClick={() => void run('content:restore', input)}>
          Restore this project’s access
        </Button>
      )}
      {item.readable && (
        <details>
          <summary className="cursor-pointer text-[12px] text-fg-3">Source details</summary>
          <div className="mt-2 space-y-2 text-[12px] text-fg-3">
            {owns && item.sharedWith.length > 0 && <p className="break-words text-fg-2">
              Shared with {item.sharedWith.map((id, i) => <span key={id}>{i > 0 && ', '}<bdi>{label(id)}</bdi></span>)}
            </p>}
            <p>From {projects.find((p) => p.id === item.ownerProjectId)?.name || 'the owning project'}</p>
            <p className="selectable break-all font-mono" title="SHA-256">
              {item.source.sha256}
            </p>
            <Select
              aria-label={`Open revision of ${item.source.name}`}
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            >
              <option value="">Open a source revision</option>
              {item.versions.map((v) => (
                <option key={v.sourceId} value={v.sourceId}>
                  Revision {v.revision} · {v.name}
                </option>
              ))}
            </Select>
            {sourceId && <SourcePreview key={sourceId} projectId={projectId} sourceId={sourceId} />}
            <div className="flex flex-wrap items-center gap-2">
              {owns && (
                <Button size="sm" disabled={saving} onClick={() => void revise()}>
                  Add revision
                </Button>
              )}
              <Button size="sm" onClick={() => void revoke()}>
                Revoke access
              </Button>
              {owns && projects.length > 1 && (
                <>
                  <p className="w-full text-fg-2">A shared project can read all past and future revisions until you revoke access. It must select the source to use it in a mission.</p>
                  <Select
                    aria-label={`Share ${item.source.name} with project`}
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    <option value="">Choose a project</option>
                    {projects
                      .filter((p) => p.id !== projectId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {label(p.id)}
                        </option>
                      ))}
                  </Select>
                  <Button
                    size="sm"
                    disabled={!target || item.sharedWith.includes(target)}
                    onClick={() =>
                      void run('content:share', { ...input, targetProjectId: target }).then((ok) => {
                        if (ok) setTarget('')
                      })
                    }
                  >
                    {item.sharedWith.includes(target) ? 'Already shared' : 'Share source'}
                  </Button>
                  {item.sharedWith.includes(target) && (
                    <Button size="sm" onClick={() => void run('content:revoke', { ...input, targetProjectId: target })}>
                      Revoke this share
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </details>
      )}
      {revisionPath && <Dialog title="Add a shared revision?" onClose={() => { if (!saving) review('') }} width={480}
        footer={<>
          <Button variant="ghost" data-autofocus disabled={saving} onClick={() => review('')}>Cancel</Button>
          <Button variant="primary" disabled={saving} onClick={() => void saveRevision(revisionPath)}>
            {saving ? 'Adding…' : 'Add shared revision'}
          </Button>
        </>}>
        <div className="space-y-3 break-words text-ui text-fg-2">
          <p><bdi className="font-semibold">{basename(revisionPath)}</bdi> will become the latest revision of <bdi>{item.source.name}</bdi>.</p>
          <p>The following projects can read this file immediately. If the source is selected, new missions will use this revision.</p>
          <ul className="list-disc space-y-1 pl-5">{item.sharedWith.map(id => <li key={id}><bdi>{label(id)}</bdi></li>)}</ul>
          <p>To keep the file in this project only, cancel and choose Attach notes instead.</p>
        </div>
      </Dialog>}
    </li>
  )
}

function PublishedPage({ projectId, pageId, revisionId, sha256 }: { projectId: string; pageId: string; revisionId: string; sha256: string }) {
  const page = useAsync(() => invoke('content:read-page', { projectId, pageId }), [projectId, pageId])
  if (page.error)
    return (
      <p role="alert" className="text-[12px] text-danger-fg">
        {page.error}
      </p>
    )
  if (!page.data) return <p className="text-[12px] text-fg-3">Opening Page…</p>
  return (
    <article className="space-y-2 rounded-card border border-line-soft p-3">
      {page.data.attribution && <p className="text-xs text-fg-3">
        {page.data.attribution.partial ? 'Partial result accepted by you' : 'Accepted by you'} in fai chat · Work revision {page.data.attribution.workRevision}
      </p>}
      <Markdown text={page.data.body} />
      <AskFai selection={{projectId,pageId,revisionId,sha256}} />
      <details>
        <summary className="cursor-pointer text-[12px] text-fg-3">Source revisions</summary>
        {page.data.sources.map((source, index) => (
          <p key={index} className="selectable break-all text-[12px]">
            {source.name} · {source.sha256}
          </p>
        ))}
      </details>
    </article>
  )
}

export function ProjectSpace({
  projectId,
  initialPageId,
  version,
  attaching,
  attachError,
  onAttach
}: {
  projectId: string
  initialPageId?: string
  version: number
  attaching: boolean
  attachError?: string
  onAttach: () => void
}) {
  const state = useAsync(() => invoke('content:project', { projectId }), [projectId, version])
  const [pageId, setPageId] = useState(initialPageId ?? '')
  if (state.error) return <p role="alert">{state.error}</p>
  if (!state.data) return null
  const { space, library, pages, evaluations } = state.data
  return (
    <>
      <section aria-label="Library" className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[13px] font-semibold text-fg">Library</h2>
          <Button size="sm" onClick={onAttach} disabled={attaching}>
            {attaching ? 'Attaching…' : 'Attach notes'}
          </Button>
        </div>
        <p className="text-[12px] text-fg-2">Attach Markdown, text or PDFs, up to 10 MB each. New notes are selected for the next mission.</p>
        {library.some(item => item.readable && item.source.kind === 'pdf') && <p className="text-[12px] text-fg-2">
          PDF text is checked when opened or used. Open a revision in Source details to preview it. Deselect scans or unreadable PDFs before starting.
        </p>}
        {attachError && <p role="alert" className="break-words text-[12.5px] text-danger-fg">{attachError}</p>}
        {library.length ? (
          <>
            <p className="text-[12px] text-fg-3">Choose the sources to include in the next mission.</p>
            <ul>
              {library.map((item) => (
                <LibraryRow key={item.itemId + ':' + version} projectId={projectId} item={item} />
              ))}
            </ul>
          </>
        ) : (
          <p className="text-[12px] text-fg-3">Attach notes or share a source from another project.</p>
        )}
      </section>
      <section aria-label="Project space" className="space-y-2">
        <h2 className="text-[13px] font-semibold text-fg">{space.name}</h2>
        {pages.length ? (
          pages.map((page) => (
            <div key={page.id} className="space-y-2">
              <Button size="sm" onClick={() => setPageId(pageId === page.id ? '' : page.id)}>
                {page.name}
              </Button>
              {pageId === page.id && <PublishedPage key={page.id + ':' + version} projectId={projectId} pageId={page.id} revisionId={page.revisionId} sha256={page.sha256} />}
            </div>
          ))
        ) : (
          <p className="text-[12px] text-fg-3">A reviewed and accepted result appears here as a Page.</p>
        )}
      </section>
      {evaluations.length > 0 && (
        <details aria-label="Review evaluations">
          <summary className="cursor-pointer text-[13px] font-semibold">Review evaluations ({evaluations.length})</summary>
          {evaluations.map((e) => (
            <div key={e.runId} className="mt-2 space-y-1 rounded-card border border-line-soft p-3 text-[12px]">
              <p className="font-semibold">
                {e.status} · {e.turns} recorded coordinator turns
              </p>
              <p>{e.reason}</p>
              <p>Rubric · {e.rubric}</p>
              {e.status !== 'complete' && (
                <Button
                  size="sm"
                  onClick={() => void attempt('content:rerun', { projectId, runId: e.runId }, 'Could not rerun this case.')}
                >
                  Rerun with the same sources and rubric
                </Button>
              )}
              <Button
                size="sm"
                onClick={() =>
                  void attempt('content:evaluate', { projectId, runId: e.runId }, 'Could not check the evidence.')
                }
              >
                Recheck evidence
              </Button>
              {e.report && (
                <p>
                  Status {e.report.status} · Integrity {e.report.integrity} · Contract {e.report.contract}. {e.report.reason}
                </p>
              )}
            </div>
          ))}
        </details>
      )}
    </>
  )
}
