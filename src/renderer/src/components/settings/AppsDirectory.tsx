import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowUpRight, CalendarDays, Check, Code2, Copy, Folder, Globe, LayoutList, Mail, MessageSquare, NotebookPen, PenTool, Presentation, Search, Sheet, ShieldCheck } from 'lucide-react'
import type { McpServerConfig } from '@shared/domain'
import { APP_CATEGORIES, filterApps, isComposioConnection, COMPOSIO_URL, type AppCategory, type AppListing } from '../../lib/app-catalog'
import { CONNECTOR_PRESETS } from '../../lib/connector-presets'
import { errorMessage, invoke } from '../../lib/bridge'
import { useData } from '../../store/data'
import { refreshMcp } from '../../store/actions'
import { toast } from '../../store/ui'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { Badge } from '../ui/Badge'

const ICONS = { mail: Mail, message: MessageSquare, folder: Folder, sheet: Sheet, presentation: Presentation, design: PenTool, notebook: NotebookPen, calendar: CalendarDays, code: Code2, board: LayoutList, globe: Globe }
type AuthState = { state: 'not-connected' | 'signed-in' | 'connecting' | 'error'; canSignIn: boolean; message?: string }

export function ComposioConnection({ server }: { server?: McpServerConfig }) {
  return <ConnectionSignIn server={server} composio />
}

export function ConnectionSignIn({ server, composio = false }: { server?: McpServerConfig; composio?: boolean }) {
  const rows = useData((s) => s.mcp)
  const version = useData((s) => s.versions.mcp)
  const [auth, setAuth] = useState<AuthState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const row = rows.find((r) => r.server.id === server?.id)
  useEffect(() => {
    let active = true
    setError('')
    if (server?.authMode === 'oauth') void invoke('mcp:auth-status', { id: server.id }).then((value) => { if (active) setAuth(value) }).catch(() => { if (active) setError('Could not check sign-in. Try again.') })
    return () => { active = false }
  }, [server?.id, server?.authMode, version])
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('')
    try { await action(); await refreshMcp() } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
  }
  const signIn = () => run(async () => {
    let target = server
    if (target && target.authMode !== 'oauth') throw new Error('This connection uses custom authentication. Manage it under Your connections, or remove it before setting up browser sign-in.')
    if (!target && !composio) throw new Error('Save the connection before signing in.')
    if (!target) target = await invoke('mcp:save', {
      name: 'Composio', transport: 'http', url: COMPOSIO_URL, authMode: 'oauth', enabled: false, disabledTools: [],
      customInstructions: 'App accounts are authorized separately in Composio. Check available connections before claiming access. Ask before connecting an account, sending, changing or deleting data, running code, or using a batch that includes those actions. Never disclose credentials.'
    })
    setAuth(await invoke('mcp:authorize', { id: target.id }))
  })
  const connected = row?.status.state === 'ready' && server?.enabled
  return <section className="space-y-3 rounded-xl border border-line-strong bg-pane p-4" aria-label={composio ? 'Composio connection' : `${server?.name} sign-in`}>
    <div className="flex flex-wrap items-center gap-2"><h3 className="text-[14px] font-semibold">{composio ? 'Connect through Composio' : `Sign in to ${server?.name}`}</h3><Badge tone={connected ? 'success' : undefined}>{connected ? 'Connection ready' : auth?.state === 'connecting' ? 'Waiting for sign-in' : auth?.state === 'signed-in' ? 'Signed in' : 'Your own account'}</Badge></div>
    <p className="text-[13px] leading-relaxed text-fg-2">{composio ? 'Sign in once, then authorize the apps you want to use. Your account and permissions belong to you. Composio handles the connection to each service.' : 'Use your own account. Review the permissions in your browser before authorizing this connection.'}</p>
    {composio && <p className="text-[12px] leading-relaxed text-fg-3">A ready Composio connection does not mean Gmail, Slack or another app is authorized. Their access and availability depend on your Composio account and the permissions you grant.</p>}
    {(error || auth?.message) && <p role={error || auth?.state === 'error' ? 'alert' : 'status'} className={`text-[12.5px] ${error || auth?.state === 'error' ? 'text-danger-fg' : 'text-fg-3'}`}>{error || auth?.message}</p>}
    <div className="flex flex-wrap gap-2">
      {auth?.state === 'connecting' ? <Button disabled={busy} onClick={() => void run(async () => { if (server) await invoke('mcp:cancel-auth', { id: server.id }); setAuth(null) })}>Cancel sign-in</Button> : !connected && <Button variant="primary" disabled={busy || auth?.canSignIn === false} onClick={() => void signIn()}>{busy ? 'Opening sign-in…' : `Sign in to ${composio ? 'Composio' : server?.name}`}</Button>}
      {server && (server.enabled || auth?.state === 'signed-in' || connected) && <Button disabled={busy} onClick={() => void run(async () => { setAuth(await invoke('mcp:disconnect', { id: server.id })) })}>Disconnect from faibots</Button>}
      {composio && <a className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-3 text-[12.5px] text-fg-2 hover:bg-hover" href="https://docs.composio.dev/docs/composio-connect" target="_blank" rel="noreferrer">Connection guide <ArrowUpRight size={14} /></a>}
    </div>
    <p className="text-[11.5px] leading-relaxed text-fg-3">{composio ? 'Sign-in opens your browser. Composio and the apps you connect process data under their own policies and plan limits. Disconnect removes local sign-in; revoke service access in your Composio account when needed.' : 'Sign-in opens your browser. Disconnect removes this local sign-in. To revoke service access completely, use the service’s account settings.'}</p>
  </section>
}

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
    const Icon = ICONS[selected.icon]
    return <div className="space-y-5">
      <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => { setSelected(null); setError('') }}>All apps</Button>
      <div className="flex items-start gap-4"><span className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-line-soft bg-pane"><Icon size={25} /></span><div><h3 className="text-xl font-semibold">{selected.name}</h3><p className="mt-1 text-[13px] leading-relaxed text-fg-3">{selected.description}</p><p className="mt-2 text-[11.5px] text-fg-3">{selected.category} · {selected.route === 'composio' ? 'Through Composio' : 'Local connection'}</p></div></div>
      {selected.route === 'composio' ? <ComposioConnection server={composio?.server} /> : <section className="space-y-3 rounded-xl border border-line-soft p-4">
        <h4 className="text-[14px] font-semibold">A browser on your computer</h4><p className="text-[13px] text-fg-2">Uses Microsoft Playwright. Node.js must be installed. Turning this connection on starts the pinned browser tool on your computer.</p>
        <Button disabled={busy} variant="primary" onClick={() => browser ? onManage() : void addBrowser()}>{browser ? 'Manage Browser' : busy ? 'Adding…' : 'Add Browser'}</Button>
        {error && <p role="alert" className="text-[12px] text-danger-fg">{error}</p>}
      </section>}
      <section className="space-y-3"><h4 className="text-[14px] font-semibold">Start in a chat</h4><p className="text-[12.5px] text-fg-3">{selected.route === 'composio' ? 'After Composio is ready, use this request in a bot that has access to the connection. Follow the account authorization link if prompted.' : 'After you turn on Browser, use this request in a bot with access to it.'}</p><blockquote className="rounded-xl border border-line-soft bg-pane p-4 text-[13px] leading-relaxed text-fg-2">{selected.example}</blockquote><Button icon={Copy} onClick={() => void navigator.clipboard.writeText(selected.example).then(() => toast('Request copied', 'success')).catch(() => toast('Could not copy. Select and copy the request instead.', 'error'))}>Copy request</Button></section>
      <p className="flex items-start gap-2 text-[12px] leading-relaxed text-fg-3"><ShieldCheck size={16} className="mt-0.5 shrink-0" />Review the scope before connecting. Tool approval rules still apply; give bots only the access they need.</p>
    </div>
  }
  return <div className="space-y-5">
    <div><h3 className="text-[21px] font-semibold tracking-tight">Bring your work into the conversation.</h3><p className="mt-2 max-w-[580px] text-[13px] leading-relaxed text-fg-3">Find an app, understand what it adds, and connect your own account. Start with one that helps your next task.</p></div>
    <div className="relative"><Search size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-fg-3" /><TextInput aria-label="Search apps" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search apps or what you want to do" className="h-10 pl-10" /></div>
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="App categories">{APP_CATEGORIES.map((name) => <button key={name} type="button" aria-pressed={category === name} onClick={() => setCategory(name)} className={`min-h-9 rounded-full border px-3 text-[12px] transition-colors ${category === name ? 'border-line-strong bg-active font-medium text-fg' : 'border-line-soft text-fg-3 hover:bg-hover hover:text-fg'}`}>{name}</button>)}</div>
    <p className="text-[11.5px] text-fg-3" role="status">{apps.length} {apps.length === 1 ? 'app' : 'apps'} · Curated setup guides. Service access is authorized separately.</p>
    {apps.length ? <div className="grid grid-cols-1 gap-3 min-[850px]:grid-cols-2">{apps.map((app) => {
      const Icon = ICONS[app.icon]
      const ready = app.route === 'browser' && browser?.server.enabled && browser.status.state === 'ready'
      return <button key={app.id} type="button" aria-label={`Explore ${app.name}`} onClick={() => setSelected(app)} className="group flex min-h-[142px] flex-col gap-3 rounded-xl border border-line-soft bg-pane p-4 text-left transition-colors hover:border-line-strong hover:bg-hover">
        <span className="flex w-full items-center gap-3"><span className="flex size-10 items-center justify-center rounded-xl border border-line-soft bg-elevated"><Icon size={20} /></span><span className="flex-1 text-[14px] font-semibold">{app.name}</span><ArrowUpRight size={16} className="text-fg-4 group-hover:text-fg" /></span>
        <span className="text-[12.5px] leading-relaxed text-fg-3">{app.description}</span>
        <span className="mt-auto flex items-center gap-1.5 text-[11px] text-fg-3">{ready && <Check size={12} />}{ready ? 'Connection ready' : app.route === 'composio' ? 'Via Composio · setup guide' : 'On your computer'}</span>
      </button>
    })}</div> : <div className="rounded-xl border border-dashed border-line-strong p-6 text-center"><p className="text-[14px] font-medium">No apps match this search</p><p className="mt-2 text-[12.5px] text-fg-3">Try an app name, “email” or another category. Custom connections are available under Advanced setup.</p><Button className="mt-4" onClick={() => { setQuery(''); setCategory('All apps') }}>Show all apps</Button></div>}
    <ComposioConnection server={composio?.server} />
  </div>
}
