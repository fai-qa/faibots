import { useId, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { AppSettings, Bot, PermissionMode } from '@shared/domain'
import { botInactive } from '@shared/bot-availability'
import type { InvokeMap } from '@shared/ipc'
import { activePermissionPreset, CONNECTOR_DEFAULT_PERMISSION, resolveToolAccess } from '@shared/permission-presets'
import { invoke } from '../../lib/bridge'
import { plural } from '../../lib/format'
import { useAsync } from '../../lib/hooks'
import { openBot } from '../../store/actions'
import { useData, type McpRow } from '../../store/data'
import { openDetails } from '../../store/ui'
import { PermissionPresetPicker } from '../details/PermissionPresetPicker'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'

type DiscoveredTool = InvokeMap['mcp:tools']['res'][number]

function ReadyTools({ id, bot, settings }: { id: string; bot: Bot; settings: AppSettings }) {
  const tools = useAsync(() => invoke('mcp:tools', { id, cacheOnly: true }), [id])
  if (tools.loading) return <p role="status">Checking discovered tools…</p>
  if (tools.error || !tools.data || tools.data.some(tool => !tool.disabled && !tool.toolKey)) {
    return <div role="status" className="flex flex-wrap items-center gap-2">The current tool list is unavailable.
      <Button size="sm" variant="ghost" onClick={tools.reload}>Check again</Button></div>
  }
  if (tools.data.length === 0) return <p role="status">This connection reports no tools.</p>

  function policy(tool: DiscoveredTool): PermissionMode | 'disabled' {
    if (tool.disabled) return 'disabled'
    return resolveToolAccess(settings, bot, tool.toolKey!, CONNECTOR_DEFAULT_PERMISSION).mode
  }
  const rows = tools.data.map(tool => ({ key: tool.toolKey ?? tool.name, name: tool.name, mode: policy(tool) }))
  const available = rows.filter(tool => tool.mode === 'always' || tool.mode === 'ask').length
  const disabled = rows.filter(tool => tool.mode === 'disabled').length
  const blocked = rows.filter(tool => tool.mode === 'never').length
  const asks = rows.filter(tool => tool.mode === 'ask').length
  const labels = { ask: 'Ask before use', always: 'Allowed without asking', never: 'Blocked by permissions', disabled: 'Disabled on this connection' }
  return <div className="space-y-2">
    <p role="status"><strong className="font-medium text-fg">{available} of {plural(rows.length, 'tool')} available to {bot.name}.</strong></p>
    {(disabled > 0 || blocked > 0 || asks > 0) && <p>{[
      asks > 0 && `${asks} ${asks === 1 ? 'requires' : 'require'} approval`, blocked > 0 && `${blocked} blocked by permissions`, disabled > 0 && `${disabled} disabled on this connection`
    ].filter(Boolean).join(' · ')}</p>}
    <details><summary className="cursor-pointer text-[12.5px] font-medium text-fg-2">See permissions for each tool</summary>
      <ul className="mt-2 max-h-64 divide-y divide-line-soft overflow-y-auto rounded-lg border border-line-soft">
        {rows.map(tool => <li key={tool.key} className="flex flex-wrap justify-between gap-x-3 gap-y-1 px-3 py-1.5">
          <span className="min-w-0 break-all font-mono text-[12px] text-fg-2">{tool.name}</span><span>{labels[tool.mode]}</span>
        </li>)}
      </ul>
    </details>
  </div>
}

function BotTools({ row }: { row: McpRow }) {
  const [selected, setSelected] = useState('')
  const [showPolicy, setShowPolicy] = useState(false)
  const bots = useData(state => state.bots)
  const settings = useData(state => state.settings)
  const version = useData(state => state.versions.mcp)
  const labelId = useId()
  const policyId = useId()
  const bot = bots.find(item => item.id === selected) ?? bots.find(item => item.isPrimary) ?? bots[0]
  const { server, status } = row
  if (!settings) return <p role="status">Loading bot settings…</p>
  if (!bot) return <p role="status">Create a bot to review its connection access.</p>
  const granted = bot.mcpServerIds === 'all' || bot.mcpServerIds.includes(server.id)
  const explore = activePermissionPreset(settings, bot.id) === 'explore'
  const botId = bot.id

  async function reviewGrant() {
    await openBot(botId)
    openDetails('connectors', botId)
  }

  let availability
  if (!server.enabled) availability = <p role="status">{row.pendingBundle ? 'Activate the bundle first to discover its tools.' : 'This connection is off. Turn it on to discover its tools.'}</p>
  else if (status.state === 'starting') availability = <p role="status">Connecting. Tool availability will appear after discovery.</p>
  else if (status.state !== 'ready') availability = <p role="status">The connection has no current tool list. Check its connection status.</p>
  else if (status.toolCount === 0) availability = <p role="status">This connection reports no tools.</p>
  else if (botInactive(bot)) availability = <p role="status">0 of {plural(status.toolCount, 'tool')} available to {bot.name}. This bot is {bot.availability}.</p>
  else if (!granted) availability = <p role="status">0 of {plural(status.toolCount, 'tool')} available to {bot.name}. This bot has no grant for this connection.</p>
  else if (explore) availability = <p role="status">0 of {plural(status.toolCount, 'tool')} available to {bot.name}. Explore only blocks connector tools.</p>
  else availability = <ReadyTools key={`${server.id}:${server.updatedAt}:${status.toolCount}:${version}`} id={server.id} bot={bot} settings={settings} />

  return <div className="space-y-2.5 pt-2 text-[12.5px] leading-relaxed text-fg-3">
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={labelId} className="font-medium text-fg-2">Bot</label>
      <Select id={labelId} className="max-w-56" value={bot.id} onChange={event => setSelected(event.target.value)}>
        {bots.map(item => <option key={item.id} value={item.id}>{item.name} · @{item.handle}{item.availability && item.availability !== 'active' ? ' · ' + item.availability : ''}</option>)}
      </Select>
    </div>
    {availability}
    <div className="flex flex-wrap gap-1">
      <Button size="sm" variant="ghost" onClick={() => void reviewGrant()}>Review connector grant</Button>
      <Button size="sm" variant="ghost" aria-expanded={showPolicy} aria-controls={policyId} onClick={() => setShowPolicy(!showPolicy)}>Review permission mode</Button>
    </div>
    <div id={policyId} hidden={!showPolicy}>{showPolicy && <PermissionPresetPicker key={bot.id} botId={bot.id} />}</div>
  </div>
}

export function ConnectionToolAccess({ row }: { row: McpRow }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const Icon = open ? ChevronDown : ChevronRight
  return <section aria-label={`Bot tool access for ${row.server.name}`} className="rounded-lg border border-line-soft p-3">
    <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)} className="flex min-h-8 w-full items-center gap-2 text-left text-[13px] font-medium text-fg-2">
      <Icon size={15} aria-hidden="true" />Bot tool access
    </button>
    <div id={panelId} hidden={!open}>{open && <BotTools row={row} />}</div>
  </section>
}
