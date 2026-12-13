import { useId, useState } from 'react'
import { ExternalLink, Plug } from 'lucide-react'
import { directConfig, savedGitHubAccess, type DirectApp, type GitHubAccess } from '@shared/direct-apps'
import { errorMessage, invoke } from '../../lib/bridge'
import { refreshMcp } from '../../store/actions'
import type { McpRow } from '../../store/data'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'
import { ConnectionSignIn } from './ConnectionSignIn'
import { ConnectionHealth } from './ConnectionHealth'

const githubAccessCopy = {
  'read-only': { label: 'Read only', detail: 'Requests only read tools from GitHub, such as viewing issues and pull requests.' },
  token: { label: 'Set by GitHub', detail: 'GitHub may offer tools that post comments or change issues if your credentials allow it.' },
  custom: { label: 'Custom configuration', detail: 'Review the saved HTTP headers in Manage connection to check the requested access.' }
}

export function DirectConnection({ app, row, manage }: { app: DirectApp; row?: McpRow; manage: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [githubAccess, setGitHubAccess] = useState<GitHubAccess>('read-only')
  const accessId = useId()
  const access = githubAccessCopy[row && app.id === 'github' ? savedGitHubAccess(row.server.headers) : githubAccess]
  async function connect() {
    setBusy(true)
    setError('')
    try {
      const server = row?.server ?? await invoke('mcp:save', directConfig(app, githubAccess))
      if (!app.oauth || server.authMode !== 'oauth') {
        if (!server.enabled) await invoke('mcp:save', { ...server, enabled: true })
        await invoke('mcp:restart', { id: server.id })
      }
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      await refreshMcp()
      setBusy(false)
    }
  }
  const live = row?.server.enabled && row.status.state === 'ready' ? row.status : undefined
  return <section aria-label={app.name + ' direct connection'} className="space-y-3 rounded-xl border border-line-strong bg-pane p-4">
    <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Plug size={16} />Connect directly to {app.name}</h3>
    <p className="text-[13px] leading-relaxed text-fg-2">{row && app.id === 'github'
      ? 'The credentials used by this connection determine which repositories are available.' : app.setup}</p>
    {app.id === 'github' && <div className="space-y-1.5">
      {row
        ? <p className="text-[13px] font-medium">GitHub access · {access.label}</p>
        : <>
          <label htmlFor={accessId} className="block text-[13px] font-medium">GitHub access</label>
          <Select id={accessId} aria-describedby={accessId + '-detail'} value={githubAccess} disabled={busy}
            onChange={event => setGitHubAccess(event.target.value === 'token' ? 'token' : 'read-only')}>
            <option value="read-only">Read only</option>
            <option value="token">Use token permissions</option>
          </Select>
        </>}
      <p id={accessId + '-detail'} className="text-[12.5px] leading-relaxed text-fg-2">
        {access.detail} Bot access and action approvals are managed separately in faibots.
      </p>
    </div>}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-fg-3">
      <code className="selectable break-all">{app.endpoint}</code>
      <a className="inline-flex items-center gap-1 underline" href={app.guide} target="_blank" rel="noreferrer">Official setup guide <ExternalLink size={12} /></a>
    </div>
    {row?.server.authMode === 'oauth' && <ConnectionSignIn server={row.server} />}
    {live && <p role="status" className="text-[13px] text-fg-2">Connected · {live.toolCount} tools discovered</p>}
    {row && <ConnectionHealth status={row.status} />}
    {error && (row?.status.state !== 'error' || row.status.message !== error) && <p role="alert" className="text-[12.5px] text-danger-fg">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {!live && (!row || row.server.authMode !== 'oauth') && <Button variant="primary" disabled={busy} onClick={() => void connect()}>{busy ? 'Checking connection…' : app.oauth && !row ? 'Set up browser sign-in' : app.id === 'figma' ? 'Check Figma Desktop connection' : row ? 'Retry connection' : 'Connect and check tools'}</Button>}
      {row && <Button onClick={manage}>Manage connection</Button>}
    </div>
  </section>
}
