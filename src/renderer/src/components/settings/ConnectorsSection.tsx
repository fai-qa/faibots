// MCP connectors: list with live status, per-tool toggles, custom instructions, import.

import clsx from 'clsx'
import { directAppFor } from '@shared/direct-apps'
import { AppBrandIcon } from '../ui/AppBrandIcon'
import { ArrowLeft, ChevronDown, ChevronRight, Download, Pencil, Plug, Plus, RefreshCw, Trash } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { McpServerConfig } from '@shared/domain'
import type { McpImportSource } from '@shared/ipc'
import { invoke } from '../../lib/bridge'
import { safeConnectionLabel, isComposioConnection } from '../../lib/app-catalog'
import { AppsDirectory, BundleActivation, ConnectionSignIn, SavedSignIn } from './AppsDirectory'
import { useData, type McpRow } from '../../store/data'
import { confirmDialog, toast } from '../../store/ui'
import { attempt, refreshMcp, reportError, run } from '../../store/actions'
import { useAsync } from '../../lib/hooks'
import { plural } from '../../lib/format'
import { Badge, EmptyState, Spinner, StatusDot } from '../ui/Badge'
import { Button, IconButton } from '../ui/Button'
import { TextArea } from '../ui/Field'
import { Toggle } from '../ui/Toggle'
import { statusInfo } from '../details/ConnectorsTab'
import { McpEditor } from './McpEditor'
import { ConnectionToolAccess } from './ConnectionToolAccess'
import { ConnectionHealth } from './ConnectionHealth'

const TRANSPORT_LABELS = { stdio: 'Command', http: 'HTTP', sse: 'SSE' } as const
const IMPORTS: { source: Exclude<McpImportSource, 'json'>; label: string }[] = [
  { source: 'claude', label: 'Claude' },
  { source: 'codex', label: 'Codex' },
  { source: 'cursor', label: 'Cursor' }
]

async function saveServer(server: McpServerConfig, patch: Partial<McpServerConfig>) {
  const { id, createdAt: _c, updatedAt: _u, ...rest } = server
  await attempt('mcp:save', { ...rest, ...patch, id }, "Couldn't save.")
  await refreshMcp()
}

type ConnectionView = { tab: 'discover' | 'connected' | 'advanced'; id?: string }

export function ConnectorsSection({ initialAppId, initialServerId, initialTab = 'discover', deferSignIn = false, onReviewBundle }: {
  onReviewBundle?: (id: string) => void
  initialAppId?: string; initialServerId?: string; initialTab?: ConnectionView['tab']; deferSignIn?: boolean
}) {
  const rows = useData((s) => s.mcp)
  const status = useData(s => s.status)
  const [editing, setEditing] = useState<McpServerConfig | 'new' | null>(null)
  const [view, setView] = useState<ConnectionView>(initialServerId !== undefined
    ? { tab: 'connected', id: initialServerId }
    : { tab: initialTab, id: initialAppId })
  const visible = view.id === undefined ? rows : rows.filter(row => row.server.id === view.id)
  const [importing, setImporting] = useState<string | null>(null)

  const importFrom = async (source: Exclude<McpImportSource, 'json'>, label: string) => {
    setImporting(source)
    try {
      const added = await invoke('mcp:import', { source })
      toast(added.length ? `Imported ${plural(added.length, 'connector')} from ${label}` : `Nothing new to import from ${label}`, added.length ? 'success' : 'info')
      await refreshMcp()
    } catch (err) {
      reportError(err, `Couldn't import from ${label}.`)
    } finally {
      setImporting(null)
    }
  }

  return (
    <div className="max-w-[760px]">
      <div role="group" aria-label="Connection views" className="mb-6 flex flex-wrap gap-1 border-b border-line-soft pb-2">
        {([{ id: 'discover', label: 'Discover apps' }, { id: 'connected', label: `Your connections (${rows.length})` }, { id: 'advanced', label: 'Add MCP server' }] as const).map((tab) => <button type="button" key={tab.id} aria-pressed={view.tab === tab.id} onClick={() => setView({ tab: tab.id })} className={clsx('min-h-10 rounded-lg px-3 text-[12.5px]', view.tab === tab.id ? 'bg-active font-semibold text-fg' : 'text-fg-3 hover:bg-hover hover:text-fg')}>{tab.label}</button>)}
      </div>
      {view.tab === 'discover' && <AppsDirectory key={view.id} initialAppId={view.id} deferSignIn={deferSignIn} onManage={id => setView({ tab: 'connected', id })} />}
      {view.tab === 'advanced' && <section aria-label="Advanced connection setup" className="space-y-4">
      <div><h3 className="text-[16px] font-semibold">Connect an MCP server</h3><p className="mt-2 text-[13px] leading-relaxed text-fg-3">For a connection your team provides, use its MCP server details or import configuration from another app on this computer. Review its command, address and permissions before enabling it.</p></div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
          Add connector
        </Button>
        <span className="ml-2 text-[12.5px] text-fg-3">Import from</span>
        {IMPORTS.map((i) => (
          <Button key={i.source} size="sm" icon={Download} onClick={() => void importFrom(i.source, i.label)} disabled={!!importing}>
            {importing === i.source ? 'Importing…' : i.label}
          </Button>
        ))}
      </div>
      </section>}
      {view.tab === 'connected' && <>
      {view.id !== undefined && <Button className="mb-3" size="sm" variant="ghost" icon={ArrowLeft} onClick={() => setView({ tab: 'connected' })}>All connections</Button>}
      {view.id !== undefined && !visible.length ? (
        status === 'loading' ? <p role="status" className="text-[13px] text-fg-3">Loading connections…</p>
          : <p role="alert" className="text-[13px] text-fg-2">This connection is unavailable. Open All connections to choose a saved connection or use Discover apps to set one up.</p>
      ) : rows.length === 0 ? (
        <EmptyState icon={Plug} title="No connectors yet">
          Start with an app from Discover, or use Add MCP server for a custom connection.
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {visible.map((r) => (
            <ServerRow key={r.server.id} row={r} deferSignIn={deferSignIn || view.id !== undefined} onReviewBundle={onReviewBundle} onEdit={() => setEditing(r.server)} />
          ))}
        </ul>
      )}
      </>}
      {editing && (editing === 'new' || rows.some(row => row.server.id === editing.id)) &&
        <McpEditor server={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function ServerRow({ row, deferSignIn, onEdit, onReviewBundle }: { row: McpRow; deferSignIn: boolean; onEdit: () => void; onReviewBundle?: (id: string) => void }) {
  const { server, status } = row
  const [open, setOpen] = useState(false)
  const info = statusInfo(status, server.enabled)
  const target = safeConnectionLabel(server)
  const brand = directAppFor(server)

  const remove = async () => {
    const ok = await confirmDialog({ title: `Remove ${server.name}?`, body: 'Bots lose its tools. You can add it again later.', confirmLabel: 'Remove', danger: true })
    if (ok && (await run('mcp:delete', { id: server.id }, "Couldn't remove."))) void refreshMcp()
  }

  return (
    <li className="rounded-xl border border-line-soft">
      <div className="flex items-center gap-3 px-4 py-3">
        {brand && <AppBrandIcon id={brand.id} size={22} />}
        <StatusDot tone={info.tone} pulse={status.state === 'starting'} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13px] font-semibold text-fg">{server.name}</span>
            <Badge>{TRANSPORT_LABELS[server.transport]}</Badge>
          </div>
          <div className="mt-0.5 truncate font-mono text-[11.5px] text-fg-3" title={target}>
            {target}
          </div>
          {status.state !== 'error' && <div className="mt-0.5 truncate text-[12px] text-fg-3" title={info.text}>{info.text}</div>}
          <ConnectionHealth status={status} />
        </div>
        {(!row.pendingBundle || server.enabled) && <Toggle label={server.enabled ? `Turn off ${server.name}` : `Turn on ${server.name}`} checked={server.enabled} onChange={(enabled) => void saveServer(server, { enabled })} />}
      </div>
      {row.pendingBundle && <div className="border-t border-line-soft px-4 py-3"><BundleActivation owner={row.pendingBundle} enabled={server.enabled} onReview={onReviewBundle} /></div>}
      {(!row.pendingBundle || server.enabled) && server.authMode === 'oauth' && <div className="border-t border-line-soft px-4 py-3">
        <SavedSignIn server={deferSignIn ? server : undefined}>
          <ConnectionSignIn server={server} composio={isComposioConnection(server)} />
        </SavedSignIn>
      </div>}
      <div className="flex flex-wrap items-center gap-1 border-t border-line-soft px-3 py-1.5">
        <Button size="sm" variant="ghost" icon={open ? ChevronDown : ChevronRight} onClick={() => setOpen((v) => !v)}>
          Tools and instructions
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={RefreshCw}
          disabled={!server.enabled}
          onClick={() => void attempt('mcp:restart', { id: server.id }, "Couldn't restart.").then(() => refreshMcp())}
        >
          Restart
        </Button>
        <Button size="sm" variant="ghost" icon={Pencil} onClick={onEdit}>
          Edit
        </Button>
        <span className="flex-1" />
        <IconButton size="sm" icon={Trash} label={`Remove ${server.name}`} tone="danger" onClick={() => void remove()} />
      </div>
      {open && <ServerDetails server={server} ready={status.state === 'ready'} />}
      <div className="px-3 pb-2"><ConnectionToolAccess row={row} /></div>
    </li>
  )
}

function ServerDetails({ server, ready }: { server: McpServerConfig; ready: boolean }) {
  const version = useData((s) => s.versions.mcp)
  const tools = useAsync(() => ready ? invoke('mcp:tools', { id: server.id, cacheOnly: true }) : Promise.resolve([]), [server.id, version, ready])
  const [instructions, setInstructions] = useState(server.customInstructions)
  useEffect(() => setInstructions(server.customInstructions), [server.customInstructions])

  const toggleTool = (name: string, on: boolean) => {
    const disabled = on ? server.disabledTools.filter((t) => t !== name) : [...new Set([...server.disabledTools, name])]
    if (tools.data) tools.setData(tools.data.map((t) => (t.name === name ? { ...t, disabled: !on } : t)))
    void saveServer(server, { disabledTools: disabled })
  }

  const list = tools.data ?? []
  const enabledCount = list.filter((t) => !t.disabled).length
  return (
    <div className="space-y-4 border-t border-line-soft px-4 py-3">
      <div>
        <div className="mb-1.5 flex items-center gap-2 text-[12.5px] font-medium text-fg-2">
          Tools {list.length > 0 && <span className="font-normal text-fg-4">{enabledCount} of {list.length} enabled</span>}
          {tools.loading && <Spinner size={12} className="text-fg-4" />}
        </div>
        {tools.error ? (
          <p className="text-[12.5px] text-danger-fg">Couldn't load this connector's tools: {tools.error}</p>
        ) : list.length === 0 && !tools.loading ? (
          <p className="text-[12.5px] text-fg-3">{ready ? 'This server has no tools.' : server.enabled ? 'Choose Restart to connect and load tools.' : 'This connection is off.'}</p>
        ) : (
          <ul className="divide-y divide-line-soft rounded-lg border border-line-soft">
            {list.map((t) => (
              <li key={t.name} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className={clsx('block font-mono text-[12px] font-medium', t.disabled ? 'text-fg-3' : 'text-fg')}>{t.name}</span>
                  {t.description && <span className="block truncate text-[12px] text-fg-3">{t.description}</span>}
                </span>
                <Toggle size="sm" label={t.disabled ? `Enable ${t.name}` : `Disable ${t.name}`} checked={!t.disabled} onChange={(v) => toggleTool(t.name, v)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <div className="mb-1.5 text-[12.5px] font-medium text-fg-2">Custom instructions</div>
        <TextArea
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          onBlur={() => instructions !== server.customInstructions && void saveServer(server, { customInstructions: instructions })}
          rows={3}
          autoGrow
          placeholder={`Added to a bot's instructions when it has ${server.name}'s tools. For example: "Always search before creating an issue."`}
          aria-label="Custom instructions"
        />
      </div>
    </div>
  )
}
