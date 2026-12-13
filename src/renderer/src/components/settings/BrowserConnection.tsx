import { useState } from 'react'
import { activePermissionPreset } from '@shared/permission-presets'
import { availableBrowserName, BROWSER_PRESET, browserPresetMode } from '../../lib/connector-presets'
import { errorMessage, invoke } from '../../lib/bridge'
import { openBot, refreshMcp } from '../../store/actions'
import { useData, type McpRow } from '../../store/data'
import { openDetails, openSettings } from '../../store/ui'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'
import { ConnectionHealth } from './ConnectionHealth'

export function BrowserConnection({ row, manage }: { row?: McpRow; manage: () => void }) {
  const [busy, setBusy] = useState<'adding' | 'checking' | null>(null)
  const [error, setError] = useState('')
  const [botId, setBotId] = useState('')
  const bots = useData(s => s.bots)
  const settings = useData(s => s.settings)
  const bot = bots.find(item => item.id === botId) ?? bots.find(item => item.isPrimary) ?? bots[0]
  const preset = settings && bot ? activePermissionPreset(settings, bot.id) : 'configured'
  const ready = row?.server.enabled && row.status.state === 'ready' ? row.status : undefined
  const hasAccess = row && bot && (bot.mcpServerIds === 'all' || bot.mcpServerIds.includes(row.server.id))

  async function configure() {
    setError('')
    setBusy(row ? 'checking' : 'adding')
    try {
      const latest = await invoke('mcp:list', undefined)
      if (!row) {
        if (!latest.some(item => browserPresetMode(item.server))) await invoke('mcp:save', {
          ...BROWSER_PRESET.server, name: availableBrowserName(latest.map(item => item.server))
        })
      } else {
        const saved = latest.find(item => item.server.id === row.server.id)?.server
        if (!saved || !browserPresetMode(saved) || saved.updatedAt !== row.server.updatedAt) {
          throw new Error('The saved browser connection changed. Review its current setup before connecting.')
        }
        if (!saved.enabled) await invoke('mcp:save', { ...saved, enabled: true })
        await invoke('mcp:restart', { id: saved.id })
      }
    } catch (cause) { setError(errorMessage(cause)) }
    finally { await refreshMcp(); setBusy(null) }
  }

  return <section aria-label="Browser connection" className="space-y-3 rounded-xl border border-line-strong bg-pane p-4">
    <h4 className="text-[15px] font-semibold">Connect a separate Chrome browser</h4>
    <p className="text-[13px] leading-relaxed text-fg-2">{row && browserPresetMode(row.server) === 'persistent'
      ? 'This saved Playwright connection uses its own browser profile and can remember sign-ins between sessions.'
      : 'Playwright opens a fresh browser session. Its sign-ins and cookies are cleared when the session closes.'} Your personal Chrome tabs stay separate.</p>
    <details className="text-[12px] text-fg-3"><summary className="cursor-pointer">Review browser setup</summary>
      <p className="mt-2">Install Node.js and Google Chrome on this computer. The first connection downloads the pinned Microsoft Playwright tool through npm.</p>
      <code className="selectable mt-2 block break-all">{['npx', ...(row?.server.args ?? BROWSER_PRESET.server.args ?? [])].join(' ')}</code>
    </details>
    <p role="status" className="text-[13px] text-fg-2">{busy === 'checking' || row?.status.state === 'starting'
      ? 'Checking browser tools…' : ready ? `Connected · ${ready.toolCount} tools discovered` : row?.server.enabled
        ? 'Browser connection needs a check.' : row ? 'Browser added · Off' : 'Add the connection, then choose when to start it.'}</p>
    {error && (row?.status.state !== 'error' || row.status.message !== error) && <p role="alert" className="text-[12.5px] text-danger-fg">{error}</p>}
    {row && <ConnectionHealth status={row.status} />}
    <div className="flex flex-wrap gap-2">
      {!ready && <Button variant="primary" disabled={!!busy || row?.status.state === 'starting'} onClick={() => void configure()}>
        {busy === 'adding' ? 'Adding…' : busy === 'checking' ? 'Checking…' : row ? 'Connect and check browser tools' : 'Add Browser'}
      </Button>}
      {row && <Button onClick={manage}>Manage Browser</Button>}
    </div>
    {row && bot && <div className="space-y-2 border-t border-line-soft pt-3">
      <label className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-fg-2">Bot access
        <Select className="max-w-56" value={bot.id} onChange={event => setBotId(event.target.value)}>
          {bots.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Select>
      </label>
      <p className="text-[12.5px] leading-relaxed text-fg-3">{hasAccess
        ? `${bot.name} has this connector assigned. ` : `Grant this connector in ${bot.name}’s Connectors tab. `}
        {preset === 'explore' ? 'Explore only hides browser tools.' : preset === 'review'
          ? 'Review actions asks before every browser tool call.' : 'Configured tools follows individual permissions. Browser tools ask by default.'}</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" onClick={async () => { await openBot(bot.id); openDetails('connectors', bot.id) }}>Review bot access</Button>
        <Button variant="ghost" size="sm" onClick={() => openSettings('permissions')}>Permission settings</Button></div>
    </div>}
  </section>
}
