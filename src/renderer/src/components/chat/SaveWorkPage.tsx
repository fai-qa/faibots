import { useEffect, useState } from 'react'
import type { WorkBrief } from '@shared/work-brief'
import type { ContentInvoke } from '@shared/project-content'
import { errorMessage, invoke, on } from '../../lib/bridge'
import { projectNames } from '../../lib/distinct-names'
import { useData } from '../../store/data'
import { navigate } from '../../store/ui'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'

export function SaveWorkPage({ brief }: { brief: WorkBrief }) {
  return <WorkDestination key={brief.id + ':' + brief.revision} brief={brief} />
}

function WorkDestination({ brief }: { brief: WorkBrief }) {
  // The live list tells us when to refresh and how to distinguish duplicate
  // names. Only the scoped response below can offer a destination.
  const projects = useData(s => s.projects)
  const labels = projectNames(projects)
  const [choosing, setChoosing] = useState(false)
  const [view, setView] = useState<ContentInvoke['content:work-destinations']['res']>()
  const [choice, setChoice] = useState<{ id: string; name: string }>()
  const project = view?.projects.find(p => p.id === choice?.id && p.name === choice.name)
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { conversationId, id: workId, revision } = brief
  useEffect(() => {
    let sequence = 0
    function load() {
      const request = ++sequence
      setView(undefined)
      setError('')
      void invoke('content:work-destinations', { conversationId, workId, revision })
        .then((next) => {
          if (request !== sequence) return
          setView(next)
          setChoice(current => next.projects.some(p => p.id === current?.id && p.name === current.name) ? current : undefined)
        })
        .catch((cause) => {
          if (request === sequence) {
            setChoice(undefined)
            setError(errorMessage(cause))
          }
        })
    }
    const off = [on('journey:changed', load), on('bots:changed', load), on('settings:changed', load)]
    load()
    return () => {
      sequence++
      off.forEach((f) => f())
    }
  }, [conversationId, workId, revision, projects, retry])

  async function save() {
    if (!project || busy) return
    setBusy(true)
    setError('')
    try {
      const saved = await invoke('content:save-work', {
        conversationId,
        workId,
        revision,
        projectId: project.id
      })
      setView((previous) => ({ projects: previous?.projects ?? [], saved }))
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  if (view?.saved)
    return (
      <Button
        size="sm"
        onClick={() => navigate({ kind: 'project', id: view.saved!.projectId, pageId: view.saved!.id })}
      >
        Open saved Page in project
      </Button>
    )
  if (!choosing)
    return (
      <div>
        <Button size="sm" disabled={!view && !error} onClick={() => {
          if (!view) setRetry(value => value + 1)
          setChoice(view?.projects.length === 1 ? view.projects[0] : undefined)
          setChoosing(true)
        }}>
          Save to project
        </Button>
        {error && <p role="alert">{error}</p>}
      </div>
    )
  return (
    <div className="space-y-1">
      {view?.projects.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="Destination project"
            value={project?.id ?? ''}
            disabled={busy}
            onChange={(event) => setChoice(view.projects.find(p => p.id === event.target.value))}
          >
            <option value="">Choose a project</option>
            {view.projects.map((p) => (
              <option value={p.id} key={p.id} dir="auto">
                {labels.get(p.id) ?? p.name}
              </option>
            ))}
          </Select>
          <Button size="sm" disabled={!project || busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save accepted result'}
          </Button>
        </div>
      ) : (
        <p>{error ? '' : view ? 'Create a project to save this result.' : 'Checking available projects…'}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {error && !view && <Button size="sm" onClick={() => setRetry(value => value + 1)}>Try again</Button>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
        setChoice(undefined)
        setChoosing(false)
        if (view) setError('')
      }}>
        Close
      </Button>
    </div>
  )
}
