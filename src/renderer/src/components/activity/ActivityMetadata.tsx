import { useState } from 'react'
import type { ActivityRecord } from '@shared/activity'
import { PR_STATUSES, TASK_TAG_COLORS, type TaskMetadata, type TaskPrReference, type TaskTag } from '@shared/task-metadata'
import { errorMessage, invoke } from '../../lib/bridge'
import { confirmDialog } from '../../store/ui'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, Select, TextInput } from '../ui/Field'

const COLORS: Record<TaskTag['color'], string> = {
  gray: 'bg-gray-500/15 text-gray-500', red: 'bg-red-500/15 text-red-500', orange: 'bg-orange-500/15 text-orange-500',
  yellow: 'bg-yellow-500/15 text-yellow-600', green: 'bg-green-500/15 text-green-600', cyan: 'bg-cyan-500/15 text-cyan-600',
  blue: 'bg-blue-500/15 text-blue-500', violet: 'bg-violet-500/15 text-violet-500'
}
export function TagLabel({ tag }: { tag: TaskTag }) {
  return <span className={`rounded px-1.5 py-0.5 text-[11px] ${COLORS[tag.color]}`}>{tag.name}</span>
}

export function ManageTagsDialog({ tags, onChanged, onClose }: { tags: TaskTag[]; onChanged: () => void; onClose: () => void }) {
  const [editing, setEditing] = useState<TaskTag>()
  const [name, setName] = useState(''), [color, setColor] = useState<TaskTag['color']>('blue')
  const [pending, setPending] = useState(false), [error, setError] = useState('')
  const run = async (action: () => Promise<unknown>) => {
    setPending(true); setError('')
    try { await action(); onChanged(); setEditing(undefined); setName('') } catch (err) { setError(errorMessage(err)) }
    finally { setPending(false) }
  }
  return <Dialog title="Manage activity tags" onClose={onClose} description="Tags are stored locally and can be used on any activity.">
    <div className="space-y-3">
      <ul className="space-y-2">{tags.map(tag => <li key={tag.id} className="flex items-center gap-2"><TagLabel tag={tag} /><span className="flex-1" />
        <Button size="sm" disabled={pending} onClick={() => { setEditing(tag); setName(tag.name); setColor(tag.color) }}>Edit</Button>
        <Button size="sm" disabled={pending} variant="danger-ghost" onClick={() => void run(async () => {
          if (await confirmDialog({ title: `Delete ${tag.name}?`, body: 'This tag will be removed from every activity.', confirmLabel: 'Delete tag', danger: true })) await invoke('activity:delete-tag', { id: tag.id })
        })}>Delete</Button></li>)}</ul>
      {!tags.length && <p className="text-[12px] text-fg-3">Create your first tag below.</p>}
      <Field label={editing ? 'Rename tag' : 'New tag'}><TextInput value={name} maxLength={60} disabled={pending} onChange={e => setName(e.target.value)} /></Field>
      <Field label="Tag color"><Select value={color} disabled={pending} onChange={e => setColor(e.target.value as TaskTag['color'])}>{TASK_TAG_COLORS.map(c => <option key={c} value={c}>{c}</option>)}</Select></Field>
      {error && <p role="alert" className="text-[12px] text-danger-fg">{error}</p>}
      <div className="flex gap-2"><Button variant="primary" disabled={pending || !name.trim()} onClick={() => void run(() => invoke('activity:save-tag', { id: editing?.id, name, color }))}>{editing ? 'Save tag' : 'Create tag'}</Button>
        {editing && <Button disabled={pending} onClick={() => { setEditing(undefined); setName('') }}>Cancel edit</Button>}</div>
    </div>
  </Dialog>
}

export function ActivityMetadataEditor({ row, botId, metadata, tags, onSaved, onClose }: {
  row: ActivityRecord; botId?: string; metadata: TaskMetadata; tags: TaskTag[]; onSaved: (metadata: TaskMetadata) => void; onClose: () => void
}) {
  const [current, setCurrent] = useState(metadata)
  const [tagRetry, setTagRetry] = useState<{ tagId: string; selected: boolean }>()
  const [reference, setReference] = useState<Omit<TaskPrReference, 'id'> & { id?: string }>({ url: '', title: '', status: 'unknown' })
  const [pending, setPending] = useState(false), [error, setError] = useState('')
  const scope = { key: row.key, botId }
  const run = async (action: () => Promise<TaskMetadata>) => {
    setPending(true); setError('')
    try { const saved = await action(); setCurrent(saved); onSaved(saved) } catch (err) { setError(errorMessage(err)) }
    finally { setPending(false) }
  }
  const changeTag = async (intent: { tagId: string; selected: boolean }) => {
    setPending(true); setError(''); setTagRetry(intent)
    try {
      const saved = await invoke('activity:change-tag', { ...scope, ...intent })
      setCurrent(saved); onSaved(saved); setTagRetry(undefined)
    } catch (err) { setError(errorMessage(err)) }
    finally { setPending(false) }
  }
  return <Dialog title="Tags and pull requests" description={row.title} onClose={onClose} width={560}>
    <div className="space-y-4">
      <fieldset disabled={pending} className="space-y-2"><legend className="mb-2 text-[13px] font-medium">Tags</legend>
        {!tags.length && <p className="text-[12px] text-fg-3">Use Manage tags in Activity to create a tag.</p>}
        {tags.map(tag => <label key={tag.id} className="flex items-center gap-2"><input type="checkbox" checked={current.tags.some(t => t.id === tag.id)} onChange={e => {
          void changeTag({ tagId: tag.id, selected: e.target.checked })
        }} /><TagLabel tag={tag} /></label>)}
      </fieldset>
      {tagRetry && !pending && <div role="status" className="space-y-2 text-[12px] text-fg-2"><p>Your requested tag change has not been saved. The reference you are editing is kept.</p><Button size="sm" onClick={() => void changeTag(tagRetry)}>Retry tag change</Button> <Button size="sm" onClick={() => setTagRetry(undefined)}>Dismiss tag change</Button></div>}
      <div className="space-y-2"><h3 className="text-[13px] font-medium">Pull requests</h3><p className="text-[12px] text-fg-3">References and status are maintained here manually. faibots does not contact the repository.</p>
        {current.pullRequests.map(pr => <div key={pr.id} className="flex items-center gap-2 rounded border border-line-soft p-2 text-[12px]">
          <a className="min-w-0 flex-1 break-words underline" href={pr.url} target="_blank" rel="noreferrer">{pr.title || new URL(pr.url).hostname}{pr.number ? ` #${pr.number}` : ''} · {pr.status}</a>
          <Button size="sm" disabled={pending} onClick={() => setReference(pr)}>Edit</Button>
          <Button size="sm" disabled={pending} variant="danger-ghost" onClick={() => void run(() => invoke('activity:delete-pr', { ...scope, id: pr.id }))}>Remove</Button>
        </div>)}
      </div>
      <fieldset disabled={pending} className="space-y-3 border-t border-line-soft pt-3"><legend className="px-1 text-[13px] font-medium">{reference.id ? 'Edit reference' : 'Add reference'}</legend>
        <Field label="Pull request URL"><TextInput value={reference.url} maxLength={2000} placeholder="https://github.com/team/repository/pull/123" onChange={e => setReference({ ...reference, url: e.target.value })} /></Field>
        <Field label="Title (optional)"><TextInput value={reference.title} maxLength={200} onChange={e => setReference({ ...reference, title: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3"><Field label="Number (optional)"><TextInput type="number" min={1} max={999999999} value={reference.number ?? ''} onChange={e => setReference({ ...reference, number: e.target.value ? Number(e.target.value) : undefined })} /></Field>
          <Field label="Recorded status"><Select value={reference.status} onChange={e => setReference({ ...reference, status: e.target.value as TaskPrReference['status'] })}>{PR_STATUSES.map(status => <option key={status} value={status}>{status}</option>)}</Select></Field></div>
        <Button disabled={!reference.url.trim()} variant="primary" onClick={() => void run(async () => {
          const saved = await invoke('activity:save-pr', { ...scope, reference }); setReference({ url: '', title: '', status: 'unknown' }); return saved
        })}>{reference.id ? 'Save reference' : 'Add reference'}</Button>
        {reference.id && <Button onClick={() => setReference({ url: '', title: '', status: 'unknown' })}>Cancel edit</Button>}
      </fieldset>
      {error && <p role="alert" className="text-[12px] text-danger-fg">{error}</p>}
    </div>
  </Dialog>
}
