// Which MCP connectors a bot may use.

import { Plug, Settings2 } from 'lucide-react'
import { useState } from 'react'
import type { Bot, McpServerStatus } from '@shared/domain'
import { useData } from '../../store/data'
import { openSettings } from '../../store/ui'
import { updateBot } from '../../store/actions'
import { EmptyState, StatusDot } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { SettingRow, Toggle } from '../ui/Toggle'

export function statusInfo(status: McpServerStatus, enabled: boolean): { tone: 'success' | 'warn' | 'danger' | 'neutral'; text: string } {
  if (!enabled) return { tone: 'neutral', text: 'Turned off' }
  switch (status.state) {
    case 'ready':
      return { tone: 'success', text: `Connected, ${status.toolCount} ${status.toolCount === 1 ? 'tool' : 'tools'}` }
    case 'starting':
      return { tone: 'warn', text: 'Connecting…' }
    case 'error':
      return { tone: 'danger', text: status.message }
    case 'stopped':
      return { tone: 'neutral', text: 'Starts when a bot needs it' }
  }
}

export function ConnectorsTab({ bot }: { bot: Bot }) {
  const rows = useData((s) => s.mcp)
  const [reviewId, setReviewId] = useState<string>()
  const all = bot.mcpServerIds === 'all'
  const chosen = new Set(all ? rows.map((r) => r.server.id) : bot.mcpServerIds)
  const showConnections = () => openSettings('connectors')

  const toggle = (id: string, on: boolean) => {
    const current = bot.mcpServerIds
    if (current === 'all') return
    const next = on ? [...new Set([...current, id])] : current.filter((x) => x !== id)
    void updateBot(bot.id, { mcpServerIds: next })
  }

  const changeAll = (on: boolean) => {
    if (on) return setReviewId(bot.id)
    const enabled = rows.filter(r => r.server.enabled).map(r => r.server.id)
    void updateBot(bot.id, { mcpServerIds: enabled })
  }
  const cancel = () => setReviewId(undefined)

  return (
    <div className="space-y-4 p-4">
      <div className="rounded-xl border border-line-soft px-3">
        <SettingRow title="Every enabled connector" description={all
          ? 'Includes future connectors. Turn this off to keep only the ones currently on, then deselect any of them.'
          : 'Only the connectors you select can start with this bot. Turning this on includes future connectors.'}>
          <Toggle label="Every enabled connector" checked={all} onChange={changeAll} />
        </SettingRow>
      </div>
      {reviewId === bot.id && !all && (
        <Dialog title="Allow every connector?" onClose={cancel} width={440}
          description={`${bot.name} (@${bot.handle}) will get every connector you enable now or later.`}
          footer={<>
            <Button variant="ghost" onClick={cancel} data-autofocus>Cancel</Button>
            <Button variant="primary" onClick={() => {
              cancel()
              void updateBot(bot.id, { mcpServerIds: 'all' })
            }}>Allow all connectors</Button>
          </>}>
          <p className="text-ui text-fg-2">
            Even a simple message can start a local program or contact a service to find its tools.
            Your tool approval settings still apply. For less access, cancel and choose individual connectors.
          </p>
        </Dialog>
      )}
      {rows.length === 0 ? (
        <EmptyState icon={Plug} title="No connectors yet" action={<Button onClick={showConnections}>Add a connector</Button>}>
          Connectors give bots tools like GitHub, Notion or your file system.
        </EmptyState>
      ) : (
        <>
          <p className="text-[12.5px] text-fg-3">
            A message can start a selected connector to find its tools. A connector that is off must be enabled first.
          </p>
          <ul className="divide-y divide-line-soft rounded-xl border border-line-soft">
            {rows.map(({ server, status }) => {
              const info = statusInfo(status, server.enabled)
              return (
                <li key={server.id} className="flex items-center gap-3 px-3 py-2.5">
                  <StatusDot tone={info.tone} pulse={status.state === 'starting'} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-medium text-fg">{server.name}</span>
                    <span className="block truncate text-[12px] text-fg-3" title={info.text}>
                      {info.text}
                    </span>
                  </span>
                  <Toggle label={`Let ${bot.name} use ${server.name}`} checked={chosen.has(server.id)} disabled={all} onChange={(v) => toggle(server.id, v)} />
                </li>
              )
            })}
          </ul>
          <Button size="sm" icon={Settings2} onClick={showConnections}>
            Manage connectors
          </Button>
        </>
      )}
    </div>
  )
}
