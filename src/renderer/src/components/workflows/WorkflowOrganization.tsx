import { useId, useState } from 'react'
import { FolderInput, Pause, Play } from 'lucide-react'
import type { Workflow, WorkflowOrganizationChange } from '@shared/workflows'
import { invoke } from '../../lib/bridge'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'

export function WorkflowOrganization({ workflow, workflows, onChanged }: {
  workflow: Workflow
  workflows: Workflow[]
  onChanged(): void
}) {
  const [folder, setFolder] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const foldersId = useId()
  const available = [...new Set(workflows.flatMap(item => item.folder ? [item.folder] : []))].sort()
  async function apply(change: WorkflowOrganizationChange) {
    setBusy(true)
    setError('')
    try {
      await invoke('workflows:organize', change)
      setFolder(null)
      onChanged()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this workflow.')
    } finally {
      setBusy(false)
    }
  }
  const selection = { id: workflow.id, revision: workflow.revision }
  return <section aria-label="Workflow organization" className="mt-4 flex flex-col gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="ghost" icon={FolderInput} disabled={busy} onClick={() => setFolder(workflow.folder ?? '')}>
        {workflow.folder || 'Move to folder'}
      </Button>
      <Button size="sm" variant="ghost" icon={workflow.paused ? Play : Pause} disabled={busy}
        onClick={() => void apply({ ...selection, action: workflow.paused ? 'resume' : 'pause' })}>
        {workflow.paused ? 'Resume workflow' : 'Pause new runs'}
      </Button>
    </div>
    {folder !== null && <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void apply({ ...selection, action: 'move', folder }) }}>
      <label className="min-w-48 text-xs text-fg-2">Folder
        <TextInput value={folder} maxLength={64} list={foldersId} autoFocus placeholder="Unfiled"
          onChange={event => setFolder(event.target.value)} />
      </label>
      <datalist id={foldersId}>{available.map(name => <option key={name} value={name} />)}</datalist>
      <Button type="submit" size="sm" disabled={busy}>Save folder</Button>
      <Button size="sm" variant="ghost" onClick={() => setFolder(null)}>Cancel</Button>
    </form>}
    {error && <p role="alert" className="text-xs text-danger-fg">{error}</p>}
  </section>
}
