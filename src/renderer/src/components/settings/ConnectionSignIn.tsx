import { useEffect, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import type { McpServerConfig } from '@shared/domain'
import { COMPOSIO_URL } from '../../lib/app-catalog'
import { errorMessage, invoke } from '../../lib/bridge'
import { useData } from '../../store/data'
import { refreshMcp } from '../../store/actions'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'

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
    setAuth(null)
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
