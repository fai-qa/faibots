import { useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowUpRight, Check, Copy, Search } from 'lucide-react'
import type { McpServerConfig } from '@shared/domain'
import type { BundleOwner } from '@shared/plugins'
import { DIRECT_APPS, directAppFor } from '@shared/direct-apps'
import { APP_CATALOG, APP_CATEGORIES, filterApps, isComposioConnection, type AppCategory } from '../../lib/app-catalog'
import { browserPresetMode } from '../../lib/connector-presets'
import { useData } from '../../store/data'
import { navigate, openSettings, toast } from '../../store/ui'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { AppBrandIcon } from '../ui/AppBrandIcon'
import { DirectConnection } from './DirectConnection'
import { ConnectionToolAccess } from './ConnectionToolAccess'
import { BrowserConnection } from './BrowserConnection'
import { ComposioConnection } from './ConnectionSignIn'
export { ComposioConnection, ConnectionSignIn } from './ConnectionSignIn'

export function BundleActivation({ owner, enabled }: { owner: BundleOwner; enabled?: boolean }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-fg-2">
    {enabled ? <p>This connection was turned on separately. Permitted bots can use it even though <bdi>{owner.name}</bdi> is inactive. After you turn it off, review the bundle to use it again.</p> :
      <p className="break-words">Review <bdi>{owner.name}</bdi> and its bot access before using this connection. Changing its command or address blocks bundle activation.</p>}
    <Button size="sm" onClick={() => navigate({ kind: 'marketplace', pluginId: owner.id })}>Review bundle</Button>
  </div>
}

/** Mounting a sign-in panel reads local OAuth status. Discovery only needs saved metadata. */
export function SavedSignIn({ server, owner, children }: { server?: McpServerConfig; owner?: BundleOwner; children: ReactNode }) {
  const [reviewedId, setReviewedId] = useState<string>()
  if (owner) return <BundleActivation owner={owner} />
  if (server?.authMode !== 'oauth' || server.id === reviewedId) return children
  return <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-fg-2">
    <p>Check the saved sign-in for <bdi>{server.name}</bdi> on this computer.</p>
    <Button size="sm" onClick={() => setReviewedId(server.id)}>Review saved sign-in</Button>
  </div>
}

export function AppsDirectory({ initialAppId, onManage, deferSignIn = false }: { initialAppId?: string; onManage: (serverId?: string) => void; deferSignIn?: boolean }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<AppCategory>('All apps')
  const [selectedId, setSelectedId] = useState(initialAppId)
  const selected = APP_CATALOG.find(app => app.id === selectedId)
  const rows = useData((s) => s.mcp)
  const composio = rows.find((row) => isComposioConnection(row.server))
  const apps = filterApps(query, category)
  const browsers = rows.filter(row => browserPresetMode(row.server))
  const browser = browsers.find(row => row.server.enabled && row.status.state === 'ready') ?? browsers[0]
  const back = <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => setSelectedId(undefined)}>All apps</Button>
  if (selectedId !== undefined && !selected) return <div className="space-y-3">
    <p role="alert" className="text-[13px] text-fg-2">This app is no longer listed. Open All apps to choose another setup guide.</p>
    {back}
  </div>
  if (selected) {
    const direct = DIRECT_APPS.find(app => app.id === selected.id)
    const matches = rows.filter(item => directAppFor(item.server)?.id === selected.id)
    const row = matches.find(item => item.server.enabled && item.status.state === 'ready') ?? matches[0]
    const fromMarketplace = deferSignIn || initialAppId !== undefined
    const account = <SavedSignIn server={fromMarketplace ? composio?.server : undefined} owner={composio?.server.enabled ? undefined : composio?.pendingBundle}>
      <ComposioConnection server={composio?.server} />
    </SavedSignIn>
    return <div className="space-y-5">
      {back}
      <div className="flex items-start gap-4"><span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-line-soft bg-pane"><AppBrandIcon id={selected.id} size={28} /></span><div><h3 className="text-xl font-semibold">{selected.name}</h3><p className="mt-1 text-[13px] leading-relaxed text-fg-3">{selected.description}</p><p className="mt-2 text-[11.5px] text-fg-3">{selected.category} · {direct ? 'Direct MCP connection' : selected.route === 'composio' ? 'Through Composio' : 'On your computer'}</p></div></div>
      {direct && <SavedSignIn server={fromMarketplace ? row?.server : undefined} owner={row?.server.enabled ? undefined : row?.pendingBundle}>
        <DirectConnection key={direct.id} app={direct} row={row} manage={() => onManage(row?.server.id)} />
      </SavedSignIn>}
      {direct && row && <ConnectionToolAccess key={`access-${row.server.id}`} row={row} />}
      {selected.route === 'composio' && (direct ? <details className="rounded-xl border border-line-soft p-3"><summary className="cursor-pointer text-[13px]">Connect through Composio instead</summary><div className="mt-2">{account}</div></details> : account)}
      {selected.route === 'browser' && (browser?.pendingBundle && !browser.server.enabled ? <BundleActivation owner={browser.pendingBundle} /> : <BrowserConnection row={browser} manage={() => onManage(browser?.server.id)} />)}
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
      return <button key={app.id} type="button" aria-label={`Explore ${app.name}`} onClick={() => setSelectedId(app.id)} className="group flex min-h-[142px] flex-col gap-3 rounded-xl border border-line-soft bg-pane p-4 text-left transition-colors hover:border-line-strong hover:bg-hover">
        <span className="flex w-full items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl border border-line-soft bg-elevated"><AppBrandIcon id={app.id} size={24} /></span><span className="flex-1 text-[14px] font-semibold">{app.name}</span><ArrowUpRight size={16} className="text-fg-4 group-hover:text-fg" /></span>
        <span className="text-[12.5px] leading-relaxed text-fg-3">{app.description}</span>
        <span className="mt-auto flex items-center gap-1.5 text-[11px] text-fg-3">{ready && <Check size={12} />}{ready ? 'Connection ready' : direct ? 'Direct MCP' : app.route === 'composio' ? 'Via Composio · setup guide' : 'On your computer'}</span>
      </button>
    })}</div> : <div className="rounded-xl border border-dashed border-line-strong p-6 text-center"><p className="text-[14px] font-medium">No apps match this search</p><p className="mt-2 text-[12.5px] text-fg-3">Try an app name, “email” or another category. Custom connections are available under Add MCP server.</p><Button className="mt-4" onClick={() => { setQuery(''); setCategory('All apps') }}>Show all apps</Button></div>}
  </div>
}
