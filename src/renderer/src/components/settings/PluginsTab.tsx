import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, FileUp, Package, RefreshCw } from 'lucide-react'
import type { InstalledPlugin, PluginCatalogEntry, PluginPreview } from '@shared/plugins'
import { activationGrants } from '@shared/plugins'
import { errorMessage, invoke } from '../../lib/bridge'
import { Button } from '../ui/Button'
import { Field, TextArea } from '../ui/Field'
import { Badge } from '../ui/Badge'
import { AppBrandIcon } from '../ui/AppBrandIcon'
import { COMPOSIO_PLUGIN, connectionBrand } from '@shared/direct-apps'
import { savedComposio } from '../../lib/app-catalog'
import { useData } from '../../store/data'
import { ConnectorsSection } from './ConnectorsSection'
import { SkillDiff } from '../details/SkillDiff'

const actionLabels = { install: 'Install bundle', update: 'Update bundle', remove: 'Remove bundle', activate: 'Activate connectors', deactivate: 'Deactivate connectors' }
const completed = { install: 'installed', update: 'updated', remove: 'removed', activate: 'connectors activated', deactivate: 'connectors deactivated' }

interface PreviewProps { preview: PluginPreview; busy: boolean; onApply: () => void; onCancel: () => void }

function ReviewActions({ preview, busy, onApply, onCancel, blocked }: PreviewProps & { blocked: boolean }) {
  const [accepted, setAccepted] = useState(false)
  return <>
    <label className="flex items-start gap-2 text-[12px] text-fg-2"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} disabled={busy || blocked} className="mt-0.5" />I reviewed these changes and the listed capabilities.</label>
    <div className="flex flex-wrap gap-2"><Button variant={preview.action === 'remove' ? 'danger' : 'primary'} disabled={busy || !accepted || blocked} onClick={onApply}>{busy ? 'Applying…' : actionLabels[preview.action]}</Button><Button disabled={busy} onClick={onCancel}>Cancel</Button></div>
  </>
}

export function PluginPreviewCard(props: PreviewProps) {
  const { preview } = props
  const panel = useRef<HTMLElement>(null)
  useEffect(() => { panel.current?.focus() }, [preview.token])
  const status = useData(s => s.status)
  const bots = useData(s => s.bots)
  const settings = useData(s => s.settings)
  const activating = preview.action === 'activate'
  const grants = activating && settings ? activationGrants(preview.resources, bots, settings) : []
  const unavailable = status !== 'ready' || !settings
  const changed = activating && JSON.stringify(grants) !== JSON.stringify(preview.grants)
  const blocked = !!preview.conflicts.length || activating && (unavailable || changed)
  return <section ref={panel} tabIndex={-1} className="space-y-3 rounded-xl border border-line-strong bg-pane p-4" aria-label="Bundle change preview">
    <div className="flex flex-wrap items-center gap-2"><h3 className="text-ui font-semibold">{preview.name}</h3><Badge>{preview.action === 'update' && preview.previousVersion && `${preview.previousVersion} → `}{preview.version}</Badge></div>
    <p className="text-[12px] text-fg-3">Review these changes before applying them.</p>
    <ul className="space-y-2">{preview.resources.map((resource, index) => <li key={`${resource.kind}-${resource.name}-${index}`} className="text-[12px]">
      <span className="font-medium">{resource.kind === 'skill' && (activating || preview.action === 'deactivate') ? 'unchanged' : resource.change} · {resource.kind} {resource.name}</span>
      <p className="mt-0.5 break-all text-fg-3">{resource.detail}</p>
      {resource.modifiedBody !== undefined && <details className="mt-2"><summary className="cursor-pointer text-fg-2">Review skill instructions</summary><SkillDiff original={resource.originalBody === undefined ? null : { name: resource.name, description: '', body: resource.originalBody }} modified={{ name: resource.name, description: resource.detail, body: resource.modifiedBody }} /></details>}
    </li>)}</ul>
    {!!preview.permissions.length && <div><h4 className="text-[12px] font-medium">Capabilities</h4><ul className="mt-1 list-inside list-disc text-[12px] text-fg-3">{preview.permissions.map((permission) => <li key={permission}>{permission}</li>)}</ul></div>}
    {preview.warnings.map((warning) => <p key={warning} className="whitespace-pre-wrap break-words text-[12px] text-fg-3">{warning}</p>)}
    {activating && <section aria-label="Connector access" className="space-y-2 rounded-lg border border-line-soft p-3 text-[12px] text-fg-2">
      <h4 className="font-semibold">Bots with connector access</h4>
      {unavailable ? <p role="status">Current bot access is unavailable. Refresh before activating.</p>
        : grants.length ? <>
          <p>To limit access, open a bot’s Connectors tab. Turn off “Every enabled connector” and deselect any connections the bot should not use.</p>
          <ul className="space-y-1">{grants.map(bot => <li key={bot.id} className="break-words">
            <bdi>{bot.name}</bdi> <bdi className="text-fg-3">@{bot.handle}</bdi>
            {' · ' + (bot.all ? 'Every enabled connector' : bot.connectors.map(c => c.name).join(', '))}
            {bot.inactive && ` · ${bot.inactive}`}
            {bot.preset === 'explore' && ' · Explore only blocks connector tools'}
          </li>)}</ul>
        </> : <p>No bot currently has access to these connections.</p>}
      {changed && !unavailable && <p role="alert">Bot access changed. Cancel this preview and review activation again.</p>}
      <p className="text-fg-3">Bot availability, tool permissions and sign-in still apply. Previously allowed tools may run without asking again.</p>
    </section>}
    {!!preview.conflicts.length && <div role="alert" className="space-y-1 rounded-lg border border-danger/30 p-3 text-[12px] text-danger-fg">
      {preview.conflicts.map((conflict) => <p key={conflict}>{conflict}</p>)}
      <p>Keep your changes. Resolve the conflicts, then choose Refresh and review the bundle again.</p>
    </div>}
    <ReviewActions key={JSON.stringify([preview.token, blocked, grants])} blocked={blocked} {...props} />
  </section>
}

export function PluginsTab({ initialPluginId, importing, onAssignSkills }: {
  initialPluginId?: string; importing?: boolean; onAssignSkills?: () => void
}) {
  const [focusedId, setFocusedId] = useState(initialPluginId)
  const shared = useData(s => savedComposio(s.mcp, true))
  const [connection, setConnection] = useState<string>()
  const returnTo = useRef<string | undefined>(undefined)
  const panel = useRef<HTMLDivElement>(null)
  const [bundles, setBundles] = useState<{ installed: InstalledPlugin[]; catalog: PluginCatalogEntry[] } | null>(null)
  const [manifest, setManifest] = useState('')
  const [preview, setPreview] = useState<PluginPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ text: string; skills: boolean; removed: boolean } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const focused = focusedId !== undefined
  const installed = bundles?.installed.filter(bundle => !focused || bundle.id === focusedId) ?? []
  const catalog = bundles?.catalog.filter(entry => !focused || entry.id === focusedId) ?? []
  const unavailable = bundles && focused && !installed.length && !catalog.length && !notice?.removed
  const refresh = async () => {
    setPreview(null)
    setLoading(true)
    setError('')
    try {
      const [installed, catalog] = await Promise.all([invoke('plugins:list', undefined), invoke('plugins:catalog', undefined)])
      setBundles({ installed, catalog })
    } catch (err) {
      setBundles(null)
      setError(`Couldn’t refresh bundles. ${errorMessage(err)} Choose Refresh to try again.`)
    } finally { setLoading(false) }
  }
  useEffect(() => { void refresh() }, [])
  const run = async (operation: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice(null)
    try { await operation() } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  const inspect = (text: string, expectedId?: string) => run(async () => {
    setPreview(null)
    const next = await invoke('plugins:preview', { manifest: text })
    if (expectedId !== undefined && next.id !== expectedId) throw new Error('This bundle changed. Choose Refresh and review it again.')
    setPreview(next)
  })
  const inspectAction = (id: string, action: 'remove' | 'activate' | 'deactivate') => run(async () => {
    setPreview(null)
    const next = await invoke('plugins:preview-action', { id, action })
    if (next.id !== id || next.action !== action) throw new Error('This bundle changed. Choose Refresh and review it again.')
    setPreview(next)
  })
  const apply = () => run(async () => {
    if (!preview || preview.conflicts.length) return
    // Apply can consume the token even on failure. A retry always needs a new review.
    const result = await invoke('plugins:apply', { token: preview.token }).catch(err => {
      setPreview(null)
      throw new Error(`${errorMessage(err)} Choose Refresh to check the installed version, then review any remaining changes.`)
    })
    const skills = (result.action === 'install' || result.action === 'update') &&
      preview.resources.some(r => r.kind === 'skill' && (r.change === 'add' || r.change === 'replace'))
    setNotice({ skills, removed: result.action === 'remove', text: `${preview.name} ${completed[result.action]}.${result.preserved.length ? ` Kept your changes to ${result.preserved.join(', ')}.` : ''}` })
    await refresh()
  })
  const pending = busy || loading
  useLayoutEffect(() => {
    if (connection || pending || !returnTo.current) return
    const target = [...(panel.current?.querySelectorAll<HTMLButtonElement>('[data-plugin-connection]') ?? [])]
      .find(button => button.getAttribute('data-plugin-connection') === returnTo.current)
    returnTo.current = undefined
    ;(target ?? panel.current)?.focus()
  }, [connection, pending])
  if (connection) return <div className="space-y-4">
    <Button size="sm" autoFocus icon={ArrowLeft} onClick={() => {
      returnTo.current = connection
      setConnection(undefined)
      void refresh()
    }}>Back to bundle</Button>
    <ConnectorsSection initialServerId={connection} deferSignIn onReviewBundle={id => {
      setFocusedId(id)
      setConnection(undefined)
      void refresh()
    }} />
  </div>
  return <div ref={panel} tabIndex={-1} className="space-y-5 text-fg">
    <div className="flex items-center justify-between gap-2">
      {focused ? <Button size="sm" variant="ghost" icon={ArrowLeft} disabled={pending} onClick={() => {
        setFocusedId(undefined); setPreview(null); setNotice(null)
      }}>All bundles</Button> : <h3 className="text-[13px] font-semibold">Plugin bundles</h3>}
      <Button size="sm" icon={RefreshCw} disabled={pending} onClick={() => void refresh()}>Refresh</Button>
    </div>
    <p className="text-[12.5px] leading-relaxed text-fg-3">Review the skills and connection settings in a bundle before installing. Connectors need a separate activation. Assign installed skills from a bot’s Skills tab.</p>
    {error && <div role="alert" className="rounded-lg border border-danger/30 p-3 text-[12px] text-danger-fg">{error}</div>}
    {notice && <div role="status" className="space-y-2 rounded-lg border border-line-soft p-3 text-[12px] text-fg-2">
      <p>{notice.text} {notice.skills && 'Choose which bots should use the skills in the library.'}</p>
      {notice.skills && onAssignSkills && <Button size="sm" disabled={pending} onClick={onAssignSkills}>Assign skills</Button>}
    </div>}
    {loading && <p role="status" className="text-[12px] text-fg-3">Loading bundles…</p>}
    {unavailable && <p role="alert" className="text-[13px] text-fg-2">This bundle is no longer available. Choose Refresh to check again or All bundles to find another one.</p>}
    {preview && <PluginPreviewCard key={preview.token} preview={preview} busy={busy} onApply={() => void apply()} onCancel={() => setPreview(null)} />}
    {!importing && !!catalog.length && <section aria-label="Local bundle catalog" className="space-y-2">
      <h3 className="text-[13px] font-semibold">Included bundles</h3>
      <p className="text-[12px] text-fg-3">Ready-to-review bundles included with faibots. Choose one to see its skills, connections and permissions before installing.</p>
      {catalog.map(entry => {
        const { connectors, skills } = entry.manifest
        const brand = connectors.length === 1 && connectors[0] && connectionBrand(connectors[0])
        const current = installed.find(bundle => bundle.id === entry.id)
        const existing = !current && brand === COMPOSIO_PLUGIN && shared
        const version = current?.version.localeCompare(entry.manifest.version, 'en', { numeric: true })
        const installedVersion = version !== undefined && version >= 0
        return <article key={entry.id} className="flex flex-wrap items-start gap-3 rounded-xl border border-line-soft p-4" aria-label={entry.name}>
          {brand ? <AppBrandIcon id={brand} size={24} /> : <Package size={21} aria-hidden="true" className="text-fg-3" />}
          <div className="min-w-[180px] flex-1">
            <h4 className="text-ui font-medium">{entry.name}</h4>
            <p className="mt-1 text-[12.5px] text-fg-2">{entry.description}</p>
            {brand === COMPOSIO_PLUGIN && <p className="mt-2 text-[12px] text-fg-2">
              {existing ? 'Use your saved Composio connection to avoid a duplicate.' :
                'Install the bundle, review activation, then choose Manage connection to sign in. Each app needs separate approval.'}
              {' '}<a className="underline" href="https://docs.composio.dev/docs/composio-connect" target="_blank" rel="noreferrer">Composio guide</a>
            </p>}
            <ul className="mt-2 space-y-1 text-[12px] text-fg-3">
              {skills.map(skill => <li key={skill.name}>Skill · {skill.name.replaceAll('-', ' ')}</li>)}
              {connectors.map(connector => <li key={connector.name} className="break-all">Connection · {connector.url || connector.command}{connector.authMode === 'oauth' && ' · sign-in required'}</li>)}
              {connectors.length ? <li>Review bot access before activating the connection.</li> : <li>Works locally without an app account</li>}
            </ul>
            {version !== undefined && version > 0 && <p className="mt-2 text-[12px] text-fg-2">Your installed version {current?.version} is newer than the included version {entry.manifest.version}.</p>}
          </div>
          {existing ? <Button size="sm" data-plugin-connection={existing.server.id} onClick={() => setConnection(existing.server.id)}>Manage Composio</Button> :
          <Button size="sm" disabled={pending || installedVersion} onClick={() => {
            const text = JSON.stringify(entry.manifest, null, 2)
            setManifest(text)
            void inspect(text, entry.id)
          }}>{installedVersion ? 'Installed' : current ? 'Review update' : 'Review bundle'}</Button>}
        </article>
      })}
    </section>}
    {!focused && <details open={importing} className="rounded-xl border border-line-soft p-4"><summary className="cursor-pointer text-[13px] font-medium">Advanced: import a plugin bundle</summary><section className="mt-4 space-y-2" aria-label="Import plugin bundle">
      <Field label="Bundle manifest" hint="JSON only, up to 2 MB. Bundle resources stay in faibots; credentials are configured separately.">
        <TextArea rows={7} mono placeholder={'{ "schemaVersion": 1, "id": "my-bundle", "version": "1.0.0", … }'} value={manifest} disabled={pending} onChange={(event) => { setManifest(event.target.value); setPreview(null) }} />
      </Field>
      <input ref={fileInput} type="file" accept=".json,application/json" className="hidden" aria-label="Choose bundle manifest file" onChange={(event) => {
        const file = event.target.files?.[0]; event.target.value = ''
        if (!file) return
        void run(async () => {
          setPreview(null)
          if (file.size > 2_000_000) throw new Error('Bundle manifests must be under 2 MB')
          const text = await file.text(); setManifest(text)
          setPreview(await invoke('plugins:preview', { manifest: text }))
        })
      }} />
      <div className="flex gap-2"><Button icon={FileUp} disabled={pending} onClick={() => fileInput.current?.click()}>Import JSON file</Button><Button variant="primary" disabled={pending || !manifest.trim()} onClick={() => void inspect(manifest)}>Preview changes</Button></div>
    </section></details>}
    {(!focused || !!installed.length) && <section aria-label="Installed plugin bundles" className="space-y-2">
      <h3 className="text-[13px] font-semibold">Installed bundles</h3>
      {bundles && !loading && !installed.length && <p className="text-[12px] text-fg-3">No bundles installed yet.</p>}
      {installed.map((bundle) => <article key={bundle.id} className="space-y-2 rounded-xl border border-line-soft p-4">
        <div className="flex flex-wrap items-center gap-2"><h4 className="text-ui font-semibold">{bundle.name}</h4><Badge>{bundle.version}</Badge><Badge>{bundle.active ? 'Activated' : 'Installed'}</Badge></div>
        <p className="text-[12px] text-fg-3">{bundle.description}</p>
        <ul className="space-y-1 text-[12px] text-fg-3">{bundle.resources.map(resource =>
          <li key={`${resource.kind}-${resource.name}`} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">{resource.kind === 'connector' ? 'Connection' : 'Skill'} · <bdi>{resource.name}</bdi>
              {resource.state === 'missing' && <span className="text-danger-fg"> · Missing</span>}
              {resource.state === 'changed' && <span className="text-danger-fg"> · Changes preserved on removal</span>}
            </span>
            {resource.kind === 'connector' && resource.serverId && resource.state !== 'missing' &&
              <Button size="sm" disabled={pending || !!preview} data-plugin-connection={resource.serverId}
                aria-label={'Manage connection ' + resource.name} onClick={() => setConnection(resource.serverId)}>Manage connection</Button>}
          </li>)}</ul>
        <div className="flex flex-wrap gap-2">{bundle.resources.some((r) => r.kind === 'connector') && <Button size="sm" disabled={pending} onClick={() => void inspectAction(bundle.id, bundle.active ? 'deactivate' : 'activate')}>{bundle.active ? 'Review deactivation' : 'Review activation'}</Button>}<Button size="sm" variant="danger-ghost" disabled={pending} onClick={() => void inspectAction(bundle.id, 'remove')}>Review removal</Button></div>
        <p className="text-[11px] text-fg-4">To update, {focused && 'open All bundles and '}import a manifest with the same ID and a newer version.</p>
      </article>)}
    </section>}
  </div>
}
