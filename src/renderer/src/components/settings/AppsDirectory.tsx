import { useState } from 'react'
import { ArrowLeft, ArrowUpRight, Check, Copy, Search } from 'lucide-react'
import { DIRECT_APPS, directAppFor } from '@shared/direct-apps'
import { APP_CATEGORIES, filterApps, isComposioConnection, type AppCategory, type AppListing } from '../../lib/app-catalog'
import { CONNECTOR_PRESETS } from '../../lib/connector-presets'
import { errorMessage, invoke } from '../../lib/bridge'
import { useData } from '../../store/data'
import { refreshMcp } from '../../store/actions'
import { openSettings, toast } from '../../store/ui'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { AppBrandIcon } from '../ui/AppBrandIcon'
import { DirectConnection } from './DirectConnection'
import { ComposioConnection } from './ConnectionSignIn'
export { ComposioConnection, ConnectionSignIn } from './ConnectionSignIn'

export function AppsDirectory({ onManage }: { onManage: () => void }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<AppCategory>('All apps')
  const [selected, setSelected] = useState<AppListing | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rows = useData((s) => s.mcp)
  const composio = rows.find((row) => isComposioConnection(row.server))
  const apps = filterApps(query, category)
  const browser = rows.find((row) => row.server.name === 'browser')
  const addBrowser = async () => {
    setBusy(true); setError('')
    try { await invoke('mcp:save', { ...CONNECTOR_PRESETS[0]!.server, enabled: false }); await refreshMcp(); onManage(); toast('Browser added. Review it and turn it on when ready.', 'success') }
    catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  if (selected) {
    const direct = DIRECT_APPS.find(app => app.id === selected.id)
    const matches = rows.filter(item => directAppFor(item.server)?.id === selected.id)
    const row = matches.find(item => item.server.enabled && item.status.state === 'ready') ?? matches[0]
    return <div className="space-y-5">
      <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => { setSelected(null); setError('') }}>All apps</Button>
      <div className="flex items-start gap-4"><span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-line-soft bg-pane"><AppBrandIcon id={selected.id} size={28} /></span><div><h3 className="text-xl font-semibold">{selected.name}</h3><p className="mt-1 text-[13px] leading-relaxed text-fg-3">{selected.description}</p><p className="mt-2 text-[11.5px] text-fg-3">{selected.category} · {direct ? 'Direct MCP connection' : selected.route === 'composio' ? 'Through Composio' : 'On your computer'}</p></div></div>
      {direct && <DirectConnection key={direct.id} app={direct} row={row} manage={onManage} />}
      {selected.route === 'composio' && (direct ? <details className="rounded-xl border border-line-soft p-3"><summary className="cursor-pointer text-[13px]">Connect through Composio instead</summary><div className="mt-2"><ComposioConnection server={composio?.server} /></div></details> : <ComposioConnection server={composio?.server} />)}
      {selected.route === 'browser' && <section className="space-y-3 rounded-xl border border-line-soft p-4">
        <h4 className="text-[14px] font-semibold">A browser on your computer</h4><p className="text-[13px] text-fg-2">Uses Microsoft Playwright. Node.js must be installed. Turning this connection on starts the pinned browser tool on your computer.</p>
        <Button disabled={busy} variant="primary" onClick={() => browser ? onManage() : void addBrowser()}>{browser ? 'Manage Browser' : busy ? 'Adding…' : 'Add Browser'}</Button>
        {error && <p role="alert" className="text-[12px] text-danger-fg">{error}</p>}
      </section>}
      <section className="space-y-3"><h4 className="text-[14px] font-semibold">Start in a chat</h4><p className="text-[12.5px] text-fg-3">Give the bot access in its Connectors tab, then try this request.</p><blockquote className="rounded-xl border border-line-soft bg-pane p-4 text-[13px] leading-relaxed text-fg-2">{selected.example}</blockquote><Button icon={Copy} onClick={() => void navigator.clipboard.writeText(selected.example).then(() => toast('Request copied', 'success')).catch(() => toast('Could not copy. Select and copy the request instead.', 'error'))}>Copy request</Button></section>

    </div>
  }
  return <div className="space-y-5">
<div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-xl font-semibold">App directory</h3><Button size="sm" onClick={() => openSettings('plugins')}>Browse plugins</Button></div>
    <div className="relative"><Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-fg-3" /><TextInput aria-label="Search apps" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search apps or what you want to do" className="h-10 pl-10" /></div>
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="App categories">{APP_CATEGORIES.map((name) => <button key={name} type="button" aria-pressed={category === name} onClick={() => setCategory(name)} className={`min-h-9 rounded-full border px-3 text-[12px] transition-colors ${category === name ? 'border-line-strong bg-active font-medium text-fg' : 'border-line-soft text-fg-3 hover:bg-hover hover:text-fg'}`}>{name}</button>)}</div>
    <p className="text-[11.5px] text-fg-3" role="status">{apps.length} {apps.length === 1 ? 'app' : 'apps'} · Service access is authorized separately.</p>
    {apps.length ? <div className="grid grid-cols-1 gap-3 min-[850px]:grid-cols-2">{apps.map((app) => {
      const direct = DIRECT_APPS.find(item => item.id === app.id)
      const directReady = rows.some(item => directAppFor(item.server)?.id === app.id && item.server.enabled && item.status.state === 'ready')
      const ready = directReady || app.route === 'browser' && browser?.server.enabled && browser.status.state === 'ready'
      return <button key={app.id} type="button" aria-label={`Explore ${app.name}`} onClick={() => setSelected(app)} className="group flex min-h-[142px] flex-col gap-3 rounded-xl border border-line-soft bg-pane p-4 text-left transition-colors hover:border-line-strong hover:bg-hover">
        <span className="flex w-full items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl border border-line-soft bg-elevated"><AppBrandIcon id={app.id} size={24} /></span><span className="flex-1 text-[14px] font-semibold">{app.name}</span><ArrowUpRight size={16} className="text-fg-4 group-hover:text-fg" /></span>
        <span className="text-[12.5px] leading-relaxed text-fg-3">{app.description}</span>
        <span className="mt-auto flex items-center gap-1.5 text-[11px] text-fg-3">{ready && <Check size={12} />}{ready ? 'Connection ready' : direct ? 'Direct MCP' : app.route === 'composio' ? 'Via Composio · setup guide' : 'On your computer'}</span>
      </button>
    })}</div> : <div className="rounded-xl border border-dashed border-line-strong p-6 text-center"><p className="text-[14px] font-medium">No apps match this search</p><p className="mt-2 text-[12.5px] text-fg-3">Try an app name, “email” or another category. Custom connections are available under Add MCP server.</p><Button className="mt-4" onClick={() => { setQuery(''); setCategory('All apps') }}>Show all apps</Button></div>}
  </div>
}
