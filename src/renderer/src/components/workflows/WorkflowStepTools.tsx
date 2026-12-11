import { useState } from 'react'
import { Check, PlugZap } from 'lucide-react'
import type { AppSettings, Bot } from '@shared/domain'
import type { WorkflowToolRequirement } from '@shared/workflows'
import { activePermissionPreset, CONNECTOR_DEFAULT_PERMISSION, resolveToolAccess } from '@shared/permission-presets'
import { errorMessage, invoke } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { updateBot } from '../../store/actions'
import { useData, type McpRow } from '../../store/data'
import { Button } from '../ui/Button'
import { Field, Select, TextInput } from '../ui/Field'

type Props = { bot: Bot; prompt: string; add: (instructions: string) => void; required?: WorkflowToolRequirement; bind: (tool?: WorkflowToolRequirement) => void; actionMode?: boolean; manageApps?: () => void }

function ToolPicker({ row, bot, settings, prompt, add, required, bind, actionMode }: Props & { row: McpRow; settings: AppSettings }) {
  const list = useAsync(() => invoke('mcp:tools', { id: row.server.id, cacheOnly: true }), [row.server.id])
  const [selected, select] = useState(required?.binding?.serverId === row.server.id ? required.name : '')
  const [query, setQuery] = useState('')
  if (list.loading) return <p role="status">Checking available actions…</p>
  if (list.error || !list.data) return <p role="status">Action list unavailable. <Button size="sm" onClick={list.reload}>Check again</Button></p>
  if (!list.data.length) return <p role="status">This connection reports no tools.</p>
  const tools = list.data.map(tool => {
    const mode = tool.toolKey && !tool.disabled ? resolveToolAccess(settings, bot, tool.toolKey, CONNECTOR_DEFAULT_PERMISSION).mode : 'never'
    return { name: tool.name, key: tool.toolKey, mode, label: tool.disabled ? 'Disabled' : !tool.toolKey ? 'Unavailable' : { ask: 'Requires approval', never: 'Blocked', always: 'Allowed' }[mode] }
  })
  const matches = tools.filter(item => item.name.replace(/[_-]/g, ' ').toLowerCase().includes(query.trim().replace(/[_-]/g, ' ').toLowerCase()))
  const tool = matches.find(item => item.name === selected && item.mode !== 'never')
  const instruction = tool ? 'Use the ' + tool.name + ' tool from ' + row.server.name + ' for this step.' : ''
  const next = [prompt.trimEnd(), instruction].filter(Boolean).join('\n')
  const bound = !!tool?.key && tool.key === required?.binding?.toolKey
  return <>
    {tools.length > 4 && <TextInput type="search" aria-label="Search actions" placeholder="Search actions…" value={query} onChange={e => setQuery(e.target.value)}/>}
    <Field label={actionMode ? 'App action' : 'Discovered tool'}><Select value={matches.some(item => item.name === selected) ? selected : ''} onChange={e => select(e.target.value)}>
      <option value="">{matches.length ? 'Choose an action' : 'No matching actions'}</option>
      {matches.map(item => <option key={item.name} value={item.name} disabled={item.mode === 'never'}>{item.name} · {item.label}</option>)}
    </Select></Field>
    <div className="flex flex-wrap gap-1.5">
      {!actionMode && <Button size="sm" disabled={!tool || prompt.includes(instruction) || next.length > 8000} onClick={() => add(next)}>Add tool to instructions</Button>}
      <Button size="sm" variant={actionMode ? 'primary' : 'secondary'} icon={bound ? Check : undefined} disabled={!tool?.key || bound} onClick={() => {
        if (tool?.key) bind({ name: tool.name, connection: row.server.name, binding: { serverId: row.server.id, toolKey: tool.key } })
      }}>{actionMode ? (bound ? 'Action selected' : 'Use this action') : 'Require successful tool call'}</Button></div>
    <p>{actionMode ? 'The action must succeed before the workflow continues.' : 'A required call must succeed before the next step can start. Run history records the tools the bot used.'}</p>
  </>
}

function Connection({ row, bot, settings, ...editor }: Props & { row: McpRow; settings: AppSettings }) {
  const [confirm, setConfirm] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  if (!row.server.enabled || row.status.state !== 'ready') return <p role="status">Connection {row.server.enabled ? row.status.state : 'off'}. Check Apps &amp; connections in Settings.</p>
  if (activePermissionPreset(settings, bot.id) === 'explore') return <p role="status">Explore only blocks connector tools for {bot.name}.</p>
  if (bot.mcpServerIds !== 'all' && !bot.mcpServerIds.includes(row.server.id)) {
    async function grant() {
      const current = useData.getState().botMap.get(bot.id)
      if (!current || current.mcpServerIds === 'all' || current.mcpServerIds.includes(row.server.id)) return
      setSaving(true); setError('')
      try { await updateBot(current.id, { mcpServerIds: [...current.mcpServerIds, row.server.id] }); setConfirm(false) }
      catch (err) { setError(errorMessage(err)) }
      finally { setSaving(false) }
    }
    return <div className="space-y-1.5"><p>{bot.name} needs access to this connection.</p>
      {confirm ? <><p>This grants {bot.name} access to {row.server.name} across chats and workflows, subject to its tool permissions.</p>
        <Button size="sm" disabled={saving} onClick={() => void grant()}>Grant connection</Button> <Button size="sm" disabled={saving} onClick={() => setConfirm(false)}>Keep current access</Button></> :
        <Button size="sm" onClick={() => setConfirm(true)}>Review bot access</Button>}{error && <p role="alert" className="text-danger-fg">{error}</p>}</div>
  }
  return <ToolPicker row={row} bot={bot} settings={settings} {...editor} />
}

export function WorkflowStepTools({ bot, prompt, add, required, bind, actionMode, manageApps }: Props) {
  const rows = useData(s => s.mcp), settings = useData(s => s.settings), version = useData(s => s.versions.mcp)
  const [selected, select] = useState(required?.binding?.serverId ?? '')
  const [query, setQuery] = useState('')
  const matches = rows.filter(item => item.server.name.toLowerCase().includes(query.trim().toLowerCase()))
  const row = matches.find(item => item.server.id === selected)
  const bound = rows.find(item => item.server.id === required?.binding?.serverId)
  const content = <div className="space-y-2 text-[12px] text-fg-3">
    {required?.name && <div role="status" className="space-y-1"><p className="break-words text-fg-2"><strong>{required.name}</strong> · {bound?.server.name ?? required.connection}</p>
      {(!required.binding || !bound) && <p>Choose an available connection and action to use this step here.</p>}
      <Button size="sm" variant="ghost" onClick={() => bind(undefined)}>Remove requirement</Button></div>}
    {rows.length ? <>
      {rows.length > 4 && <TextInput type="search" placeholder="Find an app…" aria-label="Find an app" value={query} onChange={e => setQuery(e.target.value)} />}
      <Field label="App connection"><Select value={row ? selected : ''} onChange={e => select(e.target.value)}>
        <option value="">{matches.length ? 'Choose a connection' : 'No matching connections'}</option>
        {matches.map(item => <option key={item.server.id} value={item.server.id}>{item.server.name} · {item.server.enabled ? item.status.state : 'off'}</option>)}
      </Select></Field>
      {row && settings && <Connection key={row.server.id+':'+row.server.updatedAt+':'+version} row={row} bot={bot} settings={settings} prompt={prompt} add={add} required={required} bind={bind} actionMode={actionMode}/>}
    </> : <div className="flex items-start gap-2"><PlugZap size={15} className="mt-0.5 shrink-0"/><p>Connect an app to choose its actions here.</p></div>}
    {manageApps && <Button size="sm" variant="ghost" onClick={manageApps}>Manage apps</Button>}
  </div>
  return actionMode ? content : <details className="rounded-lg border border-line-soft px-3 py-2 text-[12px] text-fg-3">
    <summary className="cursor-pointer font-medium text-fg-2">Connected tools</summary><div className="mt-2">{content}</div></details>
}
