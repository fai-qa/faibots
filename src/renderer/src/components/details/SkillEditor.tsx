// New / edit skill: Name, "Use when…", Markdown instructions.

import { Trash } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Bot, Id, SkillWithBody } from '@shared/domain'
import type { SkillEditPreview } from '@shared/skill-review'
import { errorMessage, invoke } from '../../lib/bridge'
import { useData } from '../../store/data'
import { confirmDialog, toast } from '../../store/ui'
import { updateBot } from '../../store/actions'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, TextArea, TextInput } from '../ui/Field'
import { Spinner } from '../ui/Badge'
import { Toggle } from '../ui/Toggle'
import { SkillDiff } from './SkillDiff'

function slugPreview(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function SkillEditor({ skillId, bot, onClose }: { skillId: Id | null; bot?: Bot; onClose: () => void }) {
  const [loaded, setLoaded] = useState<SkillWithBody | null>(null)
  const [loading, setLoading] = useState(!!skillId)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [body, setBody] = useState('')
  const [isPrivate, setPrivate] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [revision, setRevision] = useState<string>()
  const [preview, setPreview] = useState<SkillEditPreview | null>(null)
  const [notice, setNotice] = useState('')
  const busy = useRef(false), mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  useEffect(() => {
    if (!skillId) return
    let alive = true
    invoke('skills:read-for-edit', { id: skillId }).then(
      ({ skill: s, revision: nextRevision }) => {
        if (!alive) return
        setLoaded(s)
        setRevision(nextRevision)
        setName(s.name)
        setDescription(s.description)
        setBody(s.body)
        setLoading(false)
      },
      (err: unknown) => {
        if (!alive) return
        setError(errorMessage(err))
        setLoading(false)
      }
    )
    return () => { alive = false }
  }, [skillId])

  const readOnly = !!loaded?.readOnly
  const slug = slugPreview(name)

  const save = async () => {
    if (busy.current) return
    setError(null)
    if (!slug) return setError('Use at least one letter (a–z) or number')
    if (!description.trim()) return setError('Required. Describe when to use this skill.')
    if (!body.trim()) return setError('Write the instructions the Bot follows.')
    busy.current = true; setSaving(true)
    try {
      if (skillId && !loaded) throw new Error('The original skill is unavailable. Your draft has been kept.')
      if (!preview) {
        const next = await invoke('skills:preview-edit', { input: {
          id: loaded?.id, name, description: description.trim(), body,
          ownerBotId: loaded ? loaded.ownerBotId : isPrivate ? bot?.id : undefined
        }, expectedRevision: revision })
        if (mounted.current) setPreview(next)
        return
      }
      const saved = await invoke('skills:apply-edit', { token: preview.token })
      // A new library skill made from a bot's tab is assigned to that bot straight away.
      if (!loaded && bot && !isPrivate) {
        const current = useData.getState().botMap.get(bot.id)
        if (current && !current.skillIds.includes(saved.id)) await updateBot(bot.id, { skillIds: [...current.skillIds, saved.id] })
      }
      toast(loaded ? `Saved ${saved.name}` : `Added ${saved.name}`, 'success')
      if (mounted.current) onClose()
    } catch (err) {
      if (mounted.current) { setPreview(null); setError(errorMessage(err)) }
    } finally {
      busy.current = false; if (mounted.current) setSaving(false)
    }
  }

  const remove = async () => {
    if (!loaded || !revision || busy.current) return
    busy.current = true; setSaving(true); setError(null)
    try {
      const ok = await confirmDialog({ title: 'Delete this skill?', body: 'This action cannot be undone.', confirmLabel: 'Delete Skill', danger: true })
      if (!ok) return
      await invoke('skills:delete-reviewed', { id: loaded.id, expectedRevision: revision })
      if (mounted.current) onClose()
    }
    catch (err) { if (mounted.current) { setError(errorMessage(err)); setPreview(null) } }
    finally { busy.current = false; if (mounted.current) setSaving(false) }
  }

  const loadLatest = async () => {
    if (!skillId || busy.current) return
    busy.current = true; setSaving(true); setError(null); setPreview(null)
    try {
      const latest = await invoke('skills:read-for-edit', { id: skillId })
      if (mounted.current) {
        setLoaded(latest.skill); setRevision(latest.revision)
        setNotice('The original now shows the latest saved version. Your draft is unchanged. Review changes before applying.')
      }
    } catch (err) { if (mounted.current) setError(errorMessage(err)) } finally { busy.current = false; if (mounted.current) setSaving(false) }
  }
  const close = () => { if (!busy.current) onClose() }

  return (
    <Dialog
      title={loaded ? (readOnly ? loaded.name : 'Edit skill') : 'Add new skill'}
      description={
        readOnly ? `Read-only. Found in ${loaded?.dir}` : 'Describe a repeatable way of working so the Bot completes the task the same way every time.'
      }
      onClose={close}
      width={680}
      footer={
        readOnly ? (
          <Button onClick={close}>Close</Button>
        ) : (
          <>
            {loaded && (
              <Button variant="danger-ghost" icon={Trash} disabled={saving || loading} onClick={() => void remove()}>
                Delete Skill
              </Button>
            )}
            <span className="flex-1" />
            <Button variant="ghost" disabled={saving} onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void save()} disabled={saving || loading || (!!skillId && !loaded)}>
              {saving ? 'Working…' : preview ? 'Apply reviewed changes' : 'Review changes'}
            </Button>
          </>
        )
      }
    >
      {loading ? (
        <div className="flex justify-center py-10 text-fg-3">
          <Spinner />
        </div>
      ) : (
        <div className="space-y-4">
          <Field label="Name" hint={slug && slug !== name ? `Saved as ${slug}` : 'Lowercase words with dashes, like weekly-report'}>
            <TextInput value={name} onChange={(e) => { setName(e.target.value); setPreview(null) }} disabled={readOnly || saving} placeholder="weekly-report" mono data-autofocus />
          </Field>
          <Field label="Use when…" hint="Required. Describe when to use this skill.">
            <TextInput
              value={description}
              onChange={(e) => { setDescription(e.target.value); setPreview(null) }}
              disabled={readOnly || saving}
              placeholder="Use when writing the Friday status report"
            />
          </Field>
          <Field label="Instructions" hint="Markdown instructions the Bot follows when it runs this skill.">
            <TextArea value={body} onChange={(e) => { setBody(e.target.value); setPreview(null) }} disabled={readOnly || saving} rows={14} mono className="min-h-[260px]" placeholder={'# Weekly report\n\n1. …'} />
          </Field>
          {loaded && loaded.resources.length > 0 && (
            <div>
              <div className="mb-1 text-[12.5px] font-medium text-fg-2">Files in this skill</div>
              <ul className="space-y-0.5 font-mono text-[12px] text-fg-3">
                {loaded.resources.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          )}
          {!loaded && bot && (
            <label className="flex items-center justify-between gap-4 rounded-lg border border-line-soft px-3 py-2.5">
              <span>
                <span className="block text-ui font-medium text-fg">Keep it private to {bot.name}</span>
                <span className="block text-[12px] text-fg-3">Off: it goes in your library, and {bot.name} can use it now.</span>
              </span>
              <Toggle label={`Private to ${bot.name}`} checked={isPrivate} disabled={saving} onChange={(value) => { setPrivate(value); setPreview(null) }} />
            </label>
          )}
          {notice && <p role="status" className="text-[12px] text-fg-3">{notice}</p>}
          {preview && <SkillDiff original={preview.original} modified={preview.modified} />}
          {error && <div className="space-y-2"><p role="alert" className="text-[12.5px] text-danger-fg">{error}</p>{skillId && <Button size="sm" disabled={saving} onClick={() => void loadLatest()}>Load latest for comparison</Button>}</div>}
        </div>
      )}
    </Dialog>
  )
}
