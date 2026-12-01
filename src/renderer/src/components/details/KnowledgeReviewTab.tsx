import { useEffect, useRef, useState } from 'react'
import type { Bot } from '@shared/domain'
import type { KnowledgeChange, KnowledgeProposal } from '@shared/knowledge-review'
import { errorMessage, invoke } from '../../lib/bridge'
import { navigate } from '../../store/ui'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, Select, TextArea, TextInput } from '../ui/Field'

const titleFor = (change: KnowledgeChange) => change.kind === 'skill' ? `Skill: ${change.name}` : change.kind === 'memory-profile' ? 'Profile memory' : change.factId ? 'Update remembered fact' : 'New remembered fact'
const afterText = (change: KnowledgeChange) => change.kind === 'skill' ? `${change.name}\n${change.description}\n\n${change.body}` : change.kind === 'memory-profile' ? change.content : change.text
const actionable = (proposal: KnowledgeProposal) => proposal.status === 'pending' || proposal.status === 'failed'

export function KnowledgeSourceLink({ proposal }: { proposal: KnowledgeProposal }) {
  const [error, setError] = useState(''), [pending, setPending] = useState(false)
  if (!proposal.source || proposal.source.kind === 'legacy') return <p className="text-[11px] text-fg-3">Source was not recorded for this older suggestion.</p>
  if (proposal.source.kind === 'manual') return <p className="text-[11px] text-fg-3">Created by you in Review.</p>
  const open = async () => {
    setPending(true); setError('')
    try {
      const source = await invoke('knowledge:source', { botId: proposal.botId, id: proposal.id })
      navigate({ kind: 'conversation', id: source.conversationId })
    } catch (cause) { setError(errorMessage(cause)) }
    finally { setPending(false) }
  }
  return <div className="space-y-1 text-[11px] text-fg-3">
    {proposal.source.available ? <Button size="sm" disabled={pending} onClick={() => void open()}>Open source chat</Button> : <p>The source conversation or message is no longer available.</p>}
    {error && <p role="alert">{error}</p>}
  </div>
}

function NewSuggestion({ bot, onClose, onSaved }: { bot: Bot; onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<KnowledgeChange['kind']>('memory-fact')
  const [text, setText] = useState(''), [name, setName] = useState(''), [description, setDescription] = useState('')
  const [pending, setPending] = useState(false), [error, setError] = useState('')
  const busy = useRef(false)
  const close = () => { if (!busy.current) onClose() }
  const save = async () => {
    if (busy.current) return
    busy.current = true
    setPending(true); setError('')
    const change: KnowledgeChange = kind === 'memory-fact' ? { kind, text } : kind === 'memory-profile' ? { kind, content: text } : { kind, name, description, body: text }
    try { await invoke('knowledge:propose', { botId: bot.id, change }); onSaved(); onClose() }
    catch (err) { setError(errorMessage(err)) } finally { busy.current = false; setPending(false) }
  }
  return <Dialog title="Propose a knowledge change" onClose={close} description={`Save a suggestion for ${bot.name}. Review and accept it before it takes effect.`}
    footer={<><Button disabled={pending} onClick={close}>Cancel</Button><Button variant="primary" disabled={pending || (kind !== 'memory-profile' && !text.trim()) || (kind === 'skill' && (!name.trim() || !description.trim()))} onClick={() => void save()}>Save suggestion</Button></>}>
    <div className="space-y-3"><Field label="Change type"><Select disabled={pending} value={kind} onChange={e => setKind(e.target.value as KnowledgeChange['kind'])}>
      <option value="memory-fact">Remembered fact</option><option value="memory-profile">Replace profile memory</option><option value="skill">New private skill</option>
    </Select></Field>
      {kind === 'skill' && <><Field label="Skill name" hint="Lowercase letters, numbers and dashes."><TextInput value={name} maxLength={64} onChange={e => setName(e.target.value)} /></Field>
        <Field label="When to use this skill"><TextInput value={description} maxLength={1024} onChange={e => setDescription(e.target.value)} /></Field></>}
      <Field label={kind === 'skill' ? 'Skill instructions' : kind === 'memory-profile' ? 'Complete proposed profile memory' : 'Fact to remember'} hint={kind === 'memory-profile' ? 'This replaces the full profile memory. An empty suggestion clears it only after you accept.' : undefined}>
        <TextArea disabled={pending} value={text} rows={8} maxLength={kind === 'memory-fact' ? 4000 : kind === 'memory-profile' ? 20000 : 256000} onChange={e => setText(e.target.value)} /></Field>
      {error && <p role="alert" className="text-[12px] text-danger-fg">{error}</p>}
    </div>
  </Dialog>
}

export function KnowledgeReviewTab({ bot }: { bot: Bot }) {
  const [proposals, setProposals] = useState<KnowledgeProposal[]>([]), [selected, setSelected] = useState<string[]>([])
  const [history, setHistory] = useState(false), [creating, setCreating] = useState(false)
  const [pending, setPending] = useState(false), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const generation = useRef(0)
  const reload = () => setVersion(v => v + 1)
  useEffect(() => {
    let alive = true
    const load = async () => {
      const request = ++generation.current
      try { const rows = await invoke('knowledge:list', { botId: bot.id }); if (alive && request === generation.current) { setProposals(rows); setError('') } }
      catch (err) { if (alive && request === generation.current) setError(errorMessage(err)) } finally { if (alive && request === generation.current) setLoading(false) }
    }
    void load()
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 10_000)
    return () => { alive = false; generation.current++; clearInterval(timer) }
  }, [bot.id, version])
  const decide = async (ids: string[], decision: 'accept' | 'reject') => {
    generation.current++
    setPending(true); setError('')
    try {
      const result = await invoke('knowledge:decide', { botId: bot.id, ids, decision })
      setProposals(rows => rows.map(row => result.find(p => p.id === row.id) ?? row))
      setSelected(ids.filter(id => result.find(p => p.id === id)?.status === 'failed'))
      const failed = result.filter(p => p.status === 'failed').length
      if (failed) setError(`${failed} suggestion${failed === 1 ? '' : 's'} could not be applied. The drafts and errors are kept below.`)
    } catch (err) { setError(errorMessage(err)) } finally { setPending(false) }
  }
  const rows = history ? proposals : proposals.filter(actionable)
  const groups = new Map<string, KnowledgeProposal[]>()
  for (const proposal of rows) { const day = new Date(proposal.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }); groups.set(day, [...(groups.get(day) ?? []), proposal]) }
  const selectedActionable = selected.filter(id => proposals.some(p => p.id === id && actionable(p)))
  return <section aria-label="Knowledge review" className="space-y-4 p-4">
    <div><h2 className="text-[15px] font-semibold">Review knowledge changes</h2><p className="mt-1 text-[12px] text-fg-3">Suggestions wait here until you accept or reject them. Direct memory and skill tools follow your tool permissions and are separate from this review list.</p></div>
    <div className="flex flex-wrap gap-2"><Button size="sm" disabled={pending} onClick={() => setCreating(true)}>New suggestion</Button><Button size="sm" disabled={pending} onClick={reload}>Refresh</Button></div>
    <Field label="Show"><Select value={history ? 'all' : 'pending'} onChange={e => { setHistory(e.target.value === 'all'); setSelected([]) }}><option value="pending">Needs review</option><option value="all">All decisions</option></Select></Field>
    <div className="flex flex-wrap items-center gap-2 text-[12px]"><label className="flex items-center gap-1.5"><input type="checkbox" disabled={pending || !rows.some(actionable)} checked={rows.some(actionable) && rows.filter(actionable).slice(0, 100).every(p => selected.includes(p.id))}
      onChange={e => setSelected(e.target.checked ? rows.filter(actionable).slice(0, 100).map(p => p.id) : [])} />Select up to 100</label>
      <Button size="sm" disabled={pending || !selectedActionable.length} onClick={() => void decide(selectedActionable, 'accept')}>Accept selected</Button>
      <Button size="sm" disabled={pending || !selectedActionable.length} onClick={() => void decide(selectedActionable, 'reject')}>Reject selected</Button></div>
    {error && <p role="alert" className="text-[12px] text-danger-fg">{error}</p>}
    {loading && <p role="status" className="text-[12px] text-fg-3">Loading suggestions…</p>}
    {!loading && !rows.length && <p className="rounded border border-line-soft p-4 text-[12.5px] text-fg-3">No suggestions to review. Ask {bot.name} to propose a memory or skill change, or create one above.</p>}
    {[...groups].map(([day, items]) => <section key={day} className="space-y-2"><h3 className="text-[12px] font-semibold text-fg-3">{day}</h3>{items.map(proposal => <article key={proposal.id} className="space-y-2 rounded-lg border border-line-soft p-3">
      <div className="flex items-start gap-2">{actionable(proposal) && <input aria-label={`Select ${titleFor(proposal.change)}`} type="checkbox" disabled={pending || (!selected.includes(proposal.id) && selected.length >= 100)} checked={selected.includes(proposal.id)} onChange={e => setSelected(ids => e.target.checked ? [...ids, proposal.id] : ids.filter(id => id !== proposal.id))} />}
        <h4 className="min-w-0 flex-1 break-words text-[13px] font-medium">{titleFor(proposal.change)}</h4><span className="text-[11px] text-fg-3">{proposal.status}</span></div>
      <KnowledgeSourceLink proposal={proposal} />
      <details className="text-[12px]" open={proposal.status === 'failed'}><summary className="cursor-pointer">Compare current-at-proposal and proposed content</summary>
        <p className="mt-2 font-medium text-fg-3">Before</p><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-sunken p-2 font-sans">{proposal.before || '(empty)'}</pre>
        <p className="mt-2 font-medium text-fg-3">Proposed</p><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-sunken p-2 font-sans">{afterText(proposal.change) || '(empty)'}</pre></details>
      {proposal.error && <p className="text-[12px] text-danger-fg">{proposal.error}</p>}
      {actionable(proposal) && <div className="flex gap-2"><Button size="sm" variant="primary" disabled={pending} onClick={() => void decide([proposal.id], 'accept')}>{proposal.status === 'failed' ? 'Retry accept' : 'Accept'}</Button><Button size="sm" disabled={pending} onClick={() => void decide([proposal.id], 'reject')}>Reject</Button></div>}
    </article>)}</section>)}
    {creating && <NewSuggestion bot={bot} onClose={() => setCreating(false)} onSaved={reload} />}
  </section>
}
