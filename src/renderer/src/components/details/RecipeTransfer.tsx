import { Download, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Bot, BotRecipe } from '@shared/domain'
import type { MarketplaceRequest } from '@shared/marketplace'
import { MAX_RECIPE_BYTES, type RecipePreview, type RecipeTransferOptions } from '@shared/recipes'
import { errorMessage, invoke } from '../../lib/bridge'
import { describeSchedule } from '@shared/routines'
import { openBot } from '../../store/actions'
import { plural } from '../../lib/format'
import { toast } from '../../store/ui'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, Select } from '../ui/Field'

function MemoryChoices({ options, onChange, counts, disabled }: {
  options: RecipeTransferOptions; onChange: (options: RecipeTransferOptions) => void
  counts?: RecipePreview['memory']; disabled?: boolean
}) {
  return <fieldset disabled={disabled} className="space-y-2 rounded-lg border border-line-soft p-3 text-[12.5px]">
    <legend className="px-1 font-medium">Optional memory</legend>
    <label className="flex items-center gap-2"><input type="checkbox" checked={!!options.includeProfileMemory}
      onChange={e => onChange({ ...options, includeProfileMemory: e.target.checked })} />
      Profile memory{counts ? ` (${counts.profile})` : ''}</label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={!!options.includeLogMemory}
      onChange={e => onChange({ ...options, includeLogMemory: e.target.checked })} />
      Remembered facts{counts ? ` (${counts.log})` : ''}</label>
    <p className="text-fg-3">Memory is left out unless you select it. Review it for personal information.</p>
  </fieldset>
}

function RoutineChoices({ options, onChange, count, disabled }: {
  options: RecipeTransferOptions; onChange: (options: RecipeTransferOptions) => void; count?: number; disabled?: boolean
}) {
  if (count === 0) return null
  return <fieldset disabled={disabled} className="space-y-2 rounded-lg border border-line-soft p-3 text-[12.5px]">
    <legend className="px-1 font-medium">Optional routines</legend>
    <label className="flex items-center gap-2"><input type="checkbox" checked={!!options.includeRoutines}
      onChange={event => onChange({ ...options, includeRoutines: event.target.checked })} />
      {count === undefined ? 'Include routine definitions' : `Import routine definitions (${count})`}</label>
    <p className="text-fg-3">Tasks and local-time schedules only. Imported routines stay off, with webhooks off. Review task paths and commands before enabling them.</p>
  </fieldset>
}

function RecipeContents({ recipe }: { recipe: BotRecipe }) {
  return <details className="rounded-lg border border-line-soft p-3 text-[12.5px]">
    <summary className="cursor-pointer font-medium">Review instructions, memory and routines</summary>
    <div className="mt-3 max-h-64 space-y-3 overflow-auto whitespace-pre-wrap break-words text-fg-2">
      <p>{recipe.profile.description || 'No description.'}</p>
      <p>{recipe.soul || 'No soul instructions.'}</p>
      {recipe.skills.map((skill, index) => <div key={index}><strong>{skill.name}</strong><p>{skill.description}</p><p>{skill.content}</p></div>)}
      {recipe.memory.map((entry, index) => <div key={index}><strong>{entry.tier === 'profile' ? 'Profile memory' : 'Remembered fact'}</strong><p>{entry.content}</p></div>)}
      {recipe.routines?.map((routine, index) => <div key={`routine-${index}`}><strong>{routine.name}</strong><p>{describeSchedule(routine.schedule)} · receiving computer’s local time · imports off</p><p>{routine.prompt}</p></div>)}
    </div>
  </details>
}

export function RecipeExportDialog({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const [options, setOptions] = useState<RecipeTransferOptions>({})
  const [recipe, setRecipe] = useState<BotRecipe>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const close = () => { if (!pending.current) onClose() }
  const preview = async () => {
    if (pending.current) return
    pending.current = true
    setBusy(true); setError('')
    try { setRecipe(await invoke('bots:export-recipe', { id: bot.id, options })) }
    catch (err) { setError(errorMessage(err)) }
    finally { pending.current = false; setBusy(false) }
  }
  const download = () => {
    if (!recipe) return
    const url = URL.createObjectURL(new Blob([JSON.stringify(recipe, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url; a.download = `${bot.handle}.faibots-bot.json`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast(`Exported ${bot.name}`, 'success'); onClose()
  }
  return <Dialog title={`Export ${bot.name}`} onClose={close}
    description="Save this bot’s profile, instructions and skills to a file you can share."
    footer={<><Button onClick={close} disabled={busy}>Cancel</Button>{recipe
      ? <Button variant="primary" icon={Download} onClick={download}>Save bot file</Button>
      : <Button variant="primary" onClick={() => void preview()} disabled={busy}>{busy ? 'Preparing…' : 'Preview export'}</Button>}</>}>
    <div className="space-y-4">
      <MemoryChoices options={options} disabled={busy} onChange={next => { setOptions(next); setRecipe(undefined) }} />
      <RoutineChoices options={options} disabled={busy} onChange={next => { setOptions(next); setRecipe(undefined) }} />
      <p className="text-[12.5px] text-fg-3">Keys, provider accounts, connector configuration, webhook tokens and run/chat history are excluded. Review free text for personal information, absolute file paths and machine-specific commands before sharing.</p>
      {error && <p role="alert" className="text-[12px] text-danger-fg">{error}</p>}
      {recipe && recipe.version >= 2 && <p className="text-[12.5px] text-fg-3">This bot file includes calendar schedules. For faibots 1.0.2, clear Include routine definitions before exporting.</p>}
      {recipe && <><p className="text-[12.5px]">{plural(recipe.skills.length, 'skill')} · {plural(recipe.memory.length, 'memory entry', 'memory entries')} · {plural(recipe.mcpServers.length, 'named connector')} · {plural(recipe.routines?.length ?? 0, 'routine definition')}</p><RecipeContents recipe={recipe} /></>}
    </div>
  </Dialog>
}

export function RecipeImportDialog({ onClose, onImported, marketplace, closing, externalError, returnToChat }: {
  onClose: () => void; onImported?: (bot: Bot) => void
  marketplace?: Extract<MarketplaceRequest, { kind: 'recipe' }>
  closing?: boolean; externalError?: string
  returnToChat?: { name: string; open: (bot: Bot) => void }
}) {
  // Keep the exact submitted file for digest verification. Parsed previews can change key order.
  const source = useRef<unknown>(undefined)
  const [preview, setPreview] = useState<RecipePreview | undefined>(marketplace?.preview)
  const duplicate = preview?.duplicates
  const [confirmed, setConfirmed] = useState(false)
  const [options, setOptions] = useState<RecipeTransferOptions>({ connectorNames: [] })
  const [working, setBusy] = useState(false)
  const busy = working || !!closing
  const [error, setError] = useState('')
  const [connectionsRefreshed, setConnectionsRefreshed] = useState(false)
  const generation = useRef(0)
  const pending = useRef(false)
  const close = () => { if (!pending.current) { generation.current++; onClose() } }
  const chooseFile = async (file: File | undefined) => {
    if (!file || pending.current) return
    pending.current = true
    const request = ++generation.current
    setBusy(true); setError(''); setPreview(undefined); setOptions({}); setConnectionsRefreshed(false)
    try {
      if (file.size > MAX_RECIPE_BYTES) throw new Error('Bot files must be 5 MB or smaller.')
      const input: unknown = JSON.parse(await file.text())
      const next = await invoke('bots:preview-recipe', { recipe: input })
      if (request !== generation.current) return
      source.current = input
      setPreview(next)
      setConfirmed(false)
      setOptions({ connectorNames: [] })
    } catch (err) { if (request === generation.current) setError(errorMessage(err)) }
    finally { if (request === generation.current) { pending.current = false; setBusy(false) } }
  }
  const refreshConnections = async () => {
    if (!preview || pending.current || closing) return
    pending.current = true
    setBusy(true); setError(''); setConnectionsRefreshed(false)
    try {
      let next: RecipePreview
      if (marketplace) {
        const current = await invoke('marketplace:pending', undefined)
        if (current?.kind !== 'recipe' || current.token !== marketplace.token) throw new Error('This review has changed. Close it and open the bot again.')
        next = current.preview
      } else {
        next = await invoke('bots:preview-recipe', { recipe: source.current })
      }
      setPreview(next)
      setConfirmed(false)
      const choices: RecipeTransferOptions = { ...options, connectorNames: [] }
      if (options.permissionOverrides) {
        choices.permissionOverrides = { ...options.permissionOverrides }
        for (const p of next.permissions) if (p.locked) choices.permissionOverrides[p.toolName] = 'never'
      }
      setOptions(choices)
      setConnectionsRefreshed(true)
    } catch (err) { setError(errorMessage(err)) }
    finally { pending.current = false; setBusy(false) }
  }
  const canCreate = !!preview && !busy && (!duplicate || confirmed)
  const importRecipe = async (destination: 'bot' | 'example' | 'chat' = 'bot') => {
    if (!canCreate || pending.current) return
    pending.current = true
    setBusy(true); setError('')
    try {
      const reviews = options.connectorNames?.map(name => {
        const connector = preview.connectors.find(c => c.name === name)
        if (!connector?.review) throw new Error('Refresh connections and select the ones this bot can use.')
        return connector.review
      })
      const choices = { ...options, ...(reviews?.length && { connectorReviews: reviews }), ...(duplicate && { copyReview: duplicate.review }) }
      const bot = marketplace
        ? await invoke('marketplace:import', { token: marketplace.token, options: choices })
        : await invoke('bots:import-recipe', { recipe: source.current, options: choices })
      if (destination !== 'chat') toast(`Added ${bot.name} to your workspace.`, 'success')
      onImported?.(bot); onClose()
      if (destination === 'chat' && returnToChat) returnToChat.open(bot)
      else if (destination === 'example' && preview.example) void openBot(bot.id, preview.example.prompt)
      else void openBot(bot.id)
    } catch (err) { setError(errorMessage(err)); setConfirmed(false); pending.current = false; setBusy(false) }
  }
  return <Dialog title={marketplace ? "Review marketplace bot" : "Import a bot"} onClose={close} width={600}
    description="Review this bot’s instructions and access before adding it to your workspace. Its first task starts when you send a message."
    footer={<><Button onClick={close} disabled={busy}>Cancel</Button><Button icon={Upload} variant="primary" disabled={!canCreate} onClick={() => void importRecipe()}>{busy ? 'Working…' : duplicate ? 'Create copy' : 'Create bot'}</Button></>}>
    <div className="space-y-4">
      {marketplace ? <p className="text-[12.5px] text-fg-3">{marketplace.entry.name !== preview?.recipe.profile.name && marketplace.entry.name + ' · '}By {marketplace.entry.creator} · version {marketplace.entry.version}. Bundled with this app. Open Profile to check or choose a model before chatting.</p> : <Field label="Bot file" hint="Choose a faibots bot file (.json), up to 5 MB."><input type="file" accept=".json,application/json" disabled={busy} onChange={e => void chooseFile(e.target.files?.[0])} className="block w-full text-[12.5px]" /></Field>}
      {error && <p role="alert" className="text-[12px] text-danger-fg">{error}</p>}
      {error && preview && <Button size="sm" disabled={busy} onClick={() => void refreshConnections()}>Refresh review</Button>}
      {externalError && <p role="alert" className="text-[12px] text-danger-fg">{externalError}</p>}
      {preview && <>
        <div><h3 className="font-semibold" dir="auto">{preview.recipe.profile.name}</h3><p className="text-[12.5px] text-fg-3">{plural(preview.recipe.skills.length, 'skill')} · {plural(preview.memory.profile + preview.memory.log, 'optional memory entry', 'optional memory entries')}</p></div>
        {preview.guidance && <section className="space-y-1 text-ui">
          <p lang="ar" dir="rtl" className="text-fg-2">{preview.guidance.taskAr}</p>
          <h3 className="font-medium">What to bring</h3>
          <p className="text-fg-2">{preview.guidance.requirements}</p>
        </section>}
        {duplicate && <section className="space-y-2 rounded-xl border border-line p-3 text-ui" aria-label="Matching bots">
          <h3 className="font-semibold">You may already have this bot</h3>
          {duplicate.matches.map(match => <div key={match.botId} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">{match.name} <bdi>@{match.handle}</bdi> · {match.installedVersion ? 'Added from version ' + match.installedVersion : 'Same name'}</span>
            <Button size="sm" disabled={busy} aria-label={'Open @' + match.handle} onClick={() => { close(); void openBot(match.botId) }}>Open bot</Button>
          </div>)}
          <label className="flex items-start gap-2"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
            Create a separate copy and keep my existing bots unchanged</label>
        </section>}
        {returnToChat && <div className="space-y-1">
          <Button size="sm" disabled={!canCreate} onClick={() => void importRecipe('chat')}>Create and return to {returnToChat.name}</Button>
          <p className="text-xs text-fg-3">Your draft stays private. Use @ in the chat to choose what to share.</p>
        </div>}
        {preview.example && <section className="space-y-2 rounded-xl border border-line-soft bg-pane p-4 text-ui" aria-label="Example task">
          <h3 className="font-semibold">Try this task</h3>
          <p className="text-xs font-medium text-fg-3">Sample input</p><p>{preview.example.prompt}</p>
          <p className="text-xs font-medium text-fg-3">{preview.example.result ? 'Example result' : 'What you can make'}</p>
          <p>{preview.example.result ?? preview.example.deliverable}</p>
          <Button size="sm" disabled={!canCreate} onClick={() => void importRecipe('example')}>Create bot with sample draft</Button>
          <p className="text-xs text-fg-3">This example opens as a draft in the new chat. Edit it and send it when you’re ready.</p>
        </section>}
        <MemoryChoices options={options} onChange={setOptions} counts={preview.memory} disabled={busy} />
        <RoutineChoices options={options} onChange={setOptions} count={preview.recipe.routines?.length ?? 0} disabled={busy} />
        <fieldset disabled={busy} className="space-y-2 rounded-lg border border-line-soft p-3 text-[12.5px]"><legend className="px-1 font-medium">Local connectors</legend>
          {!preview.connectors.length && <p className="text-fg-3">No connectors selected.</p>}
          {preview.connectors.map(c => <label key={c.name} className="flex items-center gap-2"><input type="checkbox" disabled={c.status !== 'available'} checked={options.connectorNames?.includes(c.name) ?? false}
            onChange={e => setOptions({ ...options, connectorNames: e.target.checked ? [...(options.connectorNames ?? []), c.name] : options.connectorNames?.filter(name => name !== c.name) })} />
            <span className="min-w-0 break-words">{c.name} · {c.status}</span></label>)}
          {(preview.connectors.length > 0 || preview.recipe.connectorScope !== 'selected') &&
            <Button size="sm" disabled={busy} onClick={() => void refreshConnections()}>Refresh connections</Button>}
          {connectionsRefreshed && <p role="status" className="text-fg-3">{preview.connectors.length
            ? 'Connections refreshed. Check changes in Settings before selecting the connections you trust.'
            : 'No local connections found. You can create this bot without access.'}</p>}
        </fieldset>
        <fieldset disabled={busy} className="space-y-2 rounded-lg border border-line-soft p-3 text-[12.5px]"><legend className="px-1 font-medium">Permission changes</legend>
          {!preview.permissions.length && <p className="text-fg-3">This bot uses your workspace’s tool permissions.</p>}
          {preview.permissions.map(p => <Field key={p.toolName} label={`${p.toolName} · requested: ${p.requested}`} hint={p.locked ? 'Denied by your local settings.' : undefined}><Select disabled={p.locked} value={options.permissionOverrides?.[p.toolName] ?? p.effective}
            onChange={e => setOptions({ ...options, permissionOverrides: { ...options.permissionOverrides, [p.toolName]: e.target.value as 'ask' | 'never' } })}>
            <option value="ask">Ask for approval</option><option value="never">Never allow</option></Select></Field>)}
        </fieldset>
        <RecipeContents recipe={preview.recipe} />
        <ul className="list-disc space-y-1 pl-4 text-[12px] text-fg-3">{preview.warnings.map(w => <li key={w}>{w}</li>)}</ul>
      </>}
    </div>
  </Dialog>
}
