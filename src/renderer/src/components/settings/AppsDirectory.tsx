import { useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowUpRight, Copy, Search } from 'lucide-react'
import { appHome, appToolkit } from '../../lib/app-destinations'
import type { McpServerConfig } from '@shared/domain'
import type { BundleOwner } from '@shared/plugins'
import { COMPOSIO_PLUGIN, DIRECT_APPS, directAppFor } from '@shared/direct-apps'
import { APP_CATALOG, APP_CATEGORIES, filterApps, savedComposio, type AppCategory } from '../../lib/app-catalog'
import { browserPresetMode } from '../../lib/connector-presets'
import { useData } from '../../store/data'
import { navigate, openSettings, toast } from '../../store/ui'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { DirectoryItem } from '../ui/DirectoryItem'
import { AppBrandIcon } from '../ui/AppBrandIcon'
import { DirectConnection } from './DirectConnection'
import { ConnectionToolAccess } from './ConnectionToolAccess'
import { BrowserConnection } from './BrowserConnection'
import { ComposioConnection, ComposioDisclosure } from './ConnectionSignIn'
import { PluginsTab } from './PluginsTab'
export { ComposioConnection, ConnectionSignIn } from './ConnectionSignIn'

export function BundleActivation({ owner, enabled, onReview }: { owner: BundleOwner; enabled?: boolean; onReview?: (id: string) => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-fg-2">
    {enabled ? <p>This connection was turned on separately. Permitted bots can use it even though <bdi>{owner.name}</bdi> is inactive. After you turn it off, review the bundle to use it again.</p> :
      <p className="break-words">Review <bdi>{owner.name}</bdi> and its bot access before using this connection. Changing its command or address blocks bundle activation.</p>}
    <Button size="sm" onClick={() => onReview ? onReview(owner.id) : navigate({ kind: 'marketplace', pluginId: owner.id })}>Review bundle</Button>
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
  const [settingUp, setSettingUp] = useState(false)
  const selected = APP_CATALOG.find(app => app.id === selectedId)
  const rows = useData((s) => s.mcp)
  const composio = savedComposio(rows)
  const apps = filterApps(query, category)
  const browsers = rows.filter(row => browserPresetMode(row.server))
  const browser = browsers.find(row => row.server.enabled && row.status.state === 'ready') ?? browsers[0]
  const back = <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => setSelectedId(undefined)}>All apps</Button>
  if (selectedId !== undefined && !selected) return <div className="space-y-3">
    <p role="alert" className="text-[13px] text-fg-2">This app is no longer listed. Open All apps to choose another setup guide.</p>
    {back}
  </div>
  if (selected) {
    if (settingUp) return <div className="space-y-4">
      <Button autoFocus size="sm" icon={ArrowLeft} onClick={() => setSettingUp(false)}>Back to {selected.name}</Button>
      <PluginsTab initialPluginId={COMPOSIO_PLUGIN} />
    </div>
    const direct = DIRECT_APPS.find(app => app.id === selected.id)
    const matches = rows.filter(item => directAppFor(item.server)?.id === selected.id)
    const row = matches.find(item => item.server.enabled && item.status.state === 'ready') ?? matches[0]
    const fromMarketplace = deferSignIn || initialAppId !== undefined
    const home = appHome(selected.id)
    const toolkit = appToolkit(selected)
    const request = toolkit?.request
    const account = toolkit && <div className="space-y-3">
      <div className="space-y-2 text-[13px] leading-relaxed text-fg-2">
        <h4 className="font-semibold text-fg">{selected.name} setup</h4>
        <p>{request
          ? `Sign in to Composio and give your bot access to that connection. Paste the connection request into chat, then review the permissions for ${selected.name} in your browser.`
          : 'Shopify requires a store-specific app and custom authentication in Composio. Ask your store administrator to complete setup before signing in.'}</p>
        <div className="flex flex-wrap items-center gap-3">
          {request && <Button size="sm" icon={Copy} onClick={() => void navigator.clipboard.writeText(request)
            .then(() => toast('Connection request copied', 'success'))
            .catch(() => toast('Could not copy. Try the setup guide.', 'error'))}>Copy connection request</Button>}
          <a className="inline-flex items-center gap-1 underline" href={toolkit.guide} target="_blank" rel="noreferrer">{selected.name} setup guide <ArrowUpRight size={14} /></a>
        </div>
      </div>
      {composio?.pendingBundle?.id === COMPOSIO_PLUGIN && !composio.server.enabled
        ? <BundleActivation owner={composio.pendingBundle} onReview={() => setSettingUp(true)} />
        : composio?.server.authMode === 'oauth' ? <SavedSignIn server={fromMarketplace ? composio.server : undefined} owner={composio.server.enabled ? undefined : composio.pendingBundle}>
        <ComposioConnection server={composio.server} />
      </SavedSignIn> : <><ComposioDisclosure />
      {composio && <p className="text-[12.5px] text-fg-2">Your existing connection uses custom authentication. The plugin manages browser sign-in separately and keeps your settings.</p>}
      <Button onClick={() => setSettingUp(true)}>
        <AppBrandIcon id={COMPOSIO_PLUGIN} size={18} />Set up Composio plugin
      </Button></>}
      {composio && <div className="space-y-2">
        <Button size="sm" onClick={() => onManage(composio.server.id)}>Manage Composio</Button>
        <ConnectionToolAccess key={composio.server.id} row={composio} />
      </div>}
    </div>
    return <div className="space-y-5">
      {back}
      <div className="flex items-start gap-4"><span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-line-soft bg-pane"><AppBrandIcon id={selected.id} size={28} /></span><div><h3 className="text-xl font-semibold">{selected.name}</h3><p className="mt-1 text-[13px] leading-relaxed text-fg-3">{selected.description}</p><p className="mt-2 text-[11.5px] text-fg-3">{selected.category} · {direct ? 'Direct MCP connection' : selected.route === 'composio' ? 'Through Composio' : 'On your computer'}</p></div></div>
      {home && <a className="inline-flex items-center gap-1 text-[13px] font-medium text-fg-2 hover:underline" href={home} target="_blank" rel="noreferrer">Open {selected.name} <ArrowUpRight size={15} /></a>}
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
    {apps.length ? <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,310px),1fr))] gap-x-6 gap-y-2">{apps.map((app) => {
      const direct = DIRECT_APPS.find(item => item.id === app.id)
      const directReady = rows.some(item => directAppFor(item.server)?.id === app.id && item.server.enabled && item.status.state === 'ready')
      const ready = directReady || app.route === 'browser' && browser?.server.enabled && browser.status.state === 'ready'
      return <DirectoryItem key={app.id} label={'Explore ' + app.name} onClick={() => setSelectedId(app.id)}
        icon={<AppBrandIcon id={app.id} size={26} />} name={app.name} description={app.description}
        action={ready ? 'manage' : 'add'}
        note={ready ? 'Connection ready' : direct ? 'Direct MCP' : app.route === 'composio' ? 'Via Composio · setup guide' : 'On your computer'} />
    })}</div> : <div className="rounded-xl border border-dashed border-line-strong p-6 text-center"><p className="text-[14px] font-medium">No apps match this search</p><p className="mt-2 text-[12.5px] text-fg-3">Try an app name, “email” or another category. Custom connections are available under Add MCP server.</p><Button className="mt-4" onClick={() => { setQuery(''); setCategory('All apps') }}>Show all apps</Button></div>}
  </div>
}
