import { useState } from 'react'
import { ExternalLink, Plug } from 'lucide-react'
import { directConfig, type DirectApp } from '@shared/direct-apps'
import { errorMessage, invoke } from '../../lib/bridge'
import { refreshMcp } from '../../store/actions'
import type { McpRow } from '../../store/data'
import { Button } from '../ui/Button'
import { ConnectionSignIn } from './ConnectionSignIn'

export function DirectConnection({ app, row, manage }: { app: DirectApp; row?: McpRow; manage: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function connect() {
    setBusy(true)
    setError('')
    try {
      const server = row?.server ?? await invoke('mcp:save', directConfig(app))
      if (!app.oauth || server.authMode !== 'oauth') {
        if (!server.enabled) await invoke('mcp:save', { ...server, enabled: true })
        await invoke('mcp:restart', { id: server.id })
      }
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      try { await refreshMcp() } catch (cause) { setError(errorMessage(cause)) }
      setBusy(false)
    }
  }
  const live = row?.server.enabled && row.status.state === 'ready' ? row.status : undefined
  return <section aria-label={app.name + ' direct connection'} className="space-y-3 rounded-xl border border-line-strong bg-pane p-4">
    <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Plug size={16} />Connect directly to {app.name}</h3>
    <p className="text-[13px] leading-relaxed text-fg-2">{app.setup}</p>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-fg-3">
      <code className="selectable break-all">{app.endpoint}</code>
      <a className="inline-flex items-center gap-1 underline" href={app.guide} target="_blank" rel="noreferrer">Official setup guide <ExternalLink size={12} /></a>
    </div>
    {row?.server.authMode === 'oauth' && <ConnectionSignIn server={row.server} />}
    {live && <p role="status" className="text-[13px] text-fg-2">Connected · {live.toolCount} tools discovered</p>}
    {row?.status.state === 'error' && <p role="alert" className="text-[12.5px] text-danger-fg">{row.status.message}</p>}
    {error && <p role="alert" className="text-[12.5px] text-danger-fg">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {!live && (!row || row.server.authMode !== 'oauth') && <Button variant="primary" disabled={busy} onClick={() => void connect()}>{busy ? 'Checking connection…' : app.oauth && !row ? 'Set up browser sign-in' : app.id === 'figma' ? 'Check Figma Desktop connection' : row ? 'Retry connection' : 'Connect and check tools'}</Button>}
      {row && <Button onClick={manage}>Manage connection</Button>}
    </div>
  </section>
}
