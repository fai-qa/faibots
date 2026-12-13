import { useEffect, useRef, useState } from 'react'
import { FileUp, Package, RefreshCw } from 'lucide-react'
import type { InstalledPlugin, PluginCatalogEntry, PluginPreview } from '@shared/plugins'
import { errorMessage, invoke } from '../../lib/bridge'
import { Button } from '../ui/Button'
import { Field, TextArea } from '../ui/Field'
import { Badge } from '../ui/Badge'
import { AppBrandIcon } from '../ui/AppBrandIcon'
import { directAppFor } from '@shared/direct-apps'
import { openSettings } from '../../store/ui'
import { SkillDiff } from '../details/SkillDiff'

const actionLabels = { install: 'Install bundle', update: 'Update bundle', remove: 'Remove bundle', activate: 'Activate connectors', deactivate: 'Deactivate connectors' }

export function PluginPreviewCard({ preview, busy, onApply, onCancel }: { preview: PluginPreview; busy: boolean; onApply: () => void; onCancel: () => void }) {
  const [accepted, setAccepted] = useState(false)
  return <section className="space-y-3 rounded-xl border border-line-strong bg-pane p-4" aria-label="Bundle change preview">
    <div className="flex items-center gap-2"><h3 className="text-ui font-semibold">{preview.name}</h3><Badge>{preview.previousVersion && `${preview.previousVersion} → `}{preview.version}</Badge></div>
    <p className="text-[12px] text-fg-3">Review the {preview.action} changes before applying them.</p>
    <ul className="space-y-2">{preview.resources.map((resource, index) => <li key={`${resource.kind}-${resource.name}-${index}`} className="text-[12px]">
      <span className="font-medium">{resource.change}: {resource.kind} {resource.name}</span>
      <p className="mt-0.5 break-all text-fg-3">{resource.detail}</p>
      {resource.modifiedBody !== undefined && <details className="mt-2"><summary className="cursor-pointer text-fg-2">Review skill instructions</summary><SkillDiff original={resource.originalBody === undefined ? null : { name: resource.name, description: '', body: resource.originalBody }} modified={{ name: resource.name, description: resource.detail, body: resource.modifiedBody }} /></details>}
    </li>)}</ul>
    {!!preview.permissions.length && <div><h4 className="text-[12px] font-medium">Capabilities</h4><ul className="mt-1 list-inside list-disc text-[12px] text-fg-3">{preview.permissions.map((permission) => <li key={permission}>{permission}</li>)}</ul></div>}
    {preview.warnings.map((warning) => <p key={warning} className="text-[12px] text-fg-3">{warning}</p>)}
    {!!preview.conflicts.length && <div role="alert" className="space-y-1 rounded-lg border border-danger/30 p-3 text-[12px] text-danger-fg">{preview.conflicts.map((conflict) => <p key={conflict}>{conflict}</p>)}</div>}
    <label className="flex items-start gap-2 text-[12px] text-fg-2"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} disabled={busy || !!preview.conflicts.length} className="mt-0.5" />I reviewed these changes and the listed capabilities.</label>
    <div className="flex gap-2"><Button variant={preview.action === 'remove' ? 'danger' : 'primary'} disabled={busy || !accepted || !!preview.conflicts.length} onClick={onApply}>{busy ? 'Applying…' : actionLabels[preview.action]}</Button><Button disabled={busy} onClick={onCancel}>Cancel</Button></div>
  </section>
}

export function PluginsTab() {
  const [installed, setInstalled] = useState<InstalledPlugin[]>([])
  const [catalog, setCatalog] = useState<PluginCatalogEntry[]>([])
  const [manifest, setManifest] = useState('')
  const [preview, setPreview] = useState<PluginPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const refresh = async () => {
    const [rows, examples] = await Promise.all([invoke('plugins:list', undefined), invoke('plugins:catalog', undefined)])
    setInstalled(rows); setCatalog(examples)
  }
  useEffect(() => { void refresh().catch((err) => setError(errorMessage(err))).finally(() => setLoading(false)) }, [])
  const run = async (operation: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('')
    try { await operation() } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  const inspect = (text: string) => run(async () => { setPreview(null); setPreview(await invoke('plugins:preview', { manifest: text })) })
  const inspectAction = (id: string, action: 'remove' | 'activate' | 'deactivate') => run(async () => {
    setPreview(null); setPreview(await invoke('plugins:preview-action', { id, action }))
  })
  const apply = () => run(async () => {
    if (!preview) return
    const result = await invoke('plugins:apply', { token: preview.token })
    setPreview(null)
    setNotice(`${actionLabels[result.action]} completed.${result.preserved.length ? ` Preserved changed resources: ${result.preserved.join(', ')}.` : ''}`)
    await refresh()
  })
  return <div className="space-y-5 text-fg">
    <p className="text-[12.5px] leading-relaxed text-fg-3">Plugins combine reusable skills and connection settings. Start with an included bundle below and review what it adds. Connectors need a separate activation. Assign installed skills from a bot’s Skills tab.</p>
    {error && <div role="alert" className="rounded-lg border border-danger/30 p-3 text-[12px] text-danger-fg">{error}</div>}
    {notice && <p role="status" className="text-[12px] text-fg-2">{notice}</p>}
    {preview && <PluginPreviewCard key={preview.token} preview={preview} busy={busy} onApply={() => void apply()} onCancel={() => setPreview(null)} />}
    {!!catalog.length && <section aria-label="Local bundle catalog" className="space-y-2">
      <h3 className="text-[13px] font-semibold">Included bundles</h3>
      <p className="text-[12px] text-fg-3">Ready-to-review bundles included with faibots. Choose one to see its skills, connections and permissions before installing.</p>
      {catalog.map(entry => {
        const { connectors, skills } = entry.manifest
        const brand = connectors[0] && directAppFor(connectors[0])
        const current = installed.find(bundle => bundle.id === entry.id)
        const installedVersion = current?.version === entry.manifest.version
        return <article key={entry.id} className="flex flex-wrap items-start gap-3 rounded-xl border border-line-soft p-4" aria-label={entry.name}>
          {brand ? <AppBrandIcon id={brand.id} size={24} /> : <Package size={21} aria-hidden="true" className="text-fg-3" />}
          <div className="min-w-[180px] flex-1">
            <h4 className="text-ui font-medium">{entry.name}</h4>
            <p className="mt-1 text-[12.5px] text-fg-2">{entry.description}</p>
            <ul className="mt-2 space-y-1 text-[12px] text-fg-3">
              {skills.map(skill => <li key={skill.name}>Skill · {skill.name.replaceAll('-', ' ')}</li>)}
              {connectors.map(connector => <li key={connector.name} className="break-all">Connection · {connector.url || connector.command}{connector.authMode === 'oauth' && ' · sign-in required'}</li>)}
              {connectors.length ? <li>Activate the connection, then grant access to individual bots.</li> : <li>Works locally without an app account</li>}
            </ul>
          </div>
          <Button size="sm" disabled={busy || installedVersion} onClick={() => {
            const text = JSON.stringify(entry.manifest, null, 2)
            setManifest(text)
            void inspect(text)
          }}>{installedVersion ? 'Installed' : current ? 'Review update' : 'Review bundle'}</Button>
        </article>
      })}
    </section>}
    <details className="rounded-xl border border-line-soft p-4"><summary className="cursor-pointer text-[13px] font-medium">Advanced: import a plugin bundle</summary><section className="mt-4 space-y-2" aria-label="Import plugin bundle">
      <Field label="Bundle manifest" hint="JSON only, up to 2 MB. Bundle resources stay in faibots; credentials are configured separately.">
        <TextArea rows={7} mono placeholder={'{ "schemaVersion": 1, "id": "my-bundle", "version": "1.0.0", … }'} value={manifest} disabled={busy} onChange={(event) => { setManifest(event.target.value); setPreview(null) }} />
      </Field>
      <input ref={fileInput} type="file" accept=".json,application/json" className="hidden" aria-label="Choose bundle manifest file" onChange={(event) => {
        const file = event.target.files?.[0]; event.target.value = ''
        if (!file) return
        void run(async () => {
          if (file.size > 2_000_000) throw new Error('Bundle manifests must be under 2 MB')
          const text = await file.text(); setManifest(text); setPreview(null)
          setPreview(await invoke('plugins:preview', { manifest: text }))
        })
      }} />
      <div className="flex gap-2"><Button icon={FileUp} disabled={busy} onClick={() => fileInput.current?.click()}>Import JSON file</Button><Button variant="primary" disabled={busy || !manifest.trim()} onClick={() => void inspect(manifest)}>Preview changes</Button></div>
    </section></details>
    <section aria-label="Installed plugin bundles" className="space-y-2">
      <div className="flex items-center justify-between"><h3 className="text-[13px] font-semibold">Installed bundles</h3><Button size="sm" icon={RefreshCw} disabled={busy} onClick={() => void run(refresh)}>Refresh</Button></div>
      {loading ? <p role="status" className="text-[12px] text-fg-3">Loading bundles…</p> : !installed.length && <p className="text-[12px] text-fg-3">No bundles installed yet.</p>}
      {installed.map((bundle) => <article key={bundle.id} className="space-y-2 rounded-xl border border-line-soft p-4">
        <div className="flex flex-wrap items-center gap-2"><h4 className="text-ui font-semibold">{bundle.name}</h4><Badge>{bundle.version}</Badge><Badge>{bundle.active ? 'Activated' : 'Installed'}</Badge></div>
        <p className="text-[12px] text-fg-3">{bundle.description}</p>
        <ul className="space-y-1 text-[12px] text-fg-3">{bundle.resources.map((resource) => <li key={`${resource.kind}-${resource.name}`}>{resource.kind}: {resource.name}{resource.state !== 'unchanged' && <span className="text-danger-fg"> · {resource.state}; preserved on removal</span>}</li>)}</ul>
        <div className="flex flex-wrap gap-2">{bundle.resources.some((r) => r.kind === 'connector') && <Button size="sm" disabled={busy} onClick={() => void inspectAction(bundle.id, bundle.active ? 'deactivate' : 'activate')}>{bundle.active ? 'Review deactivation' : 'Review activation'}</Button>}<Button size="sm" variant="danger-ghost" disabled={busy} onClick={() => void inspectAction(bundle.id, 'remove')}>Review removal</Button></div>
        {bundle.resources.some(r => r.kind === 'connector') && <Button size="sm" onClick={() => openSettings('connectors')}>Manage app connections</Button>}
        <p className="text-[11px] text-fg-4">To update, import a manifest with the same ID and a newer version.</p>
      </article>)}
    </section>
  </div>
}
