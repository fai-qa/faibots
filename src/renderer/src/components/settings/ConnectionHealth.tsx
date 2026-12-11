import type { McpServerStatus } from '@shared/domain'
import { formatFull, plural } from '../../lib/format'

const failedStep = {
  configuration: 'Check connection settings',
  connect: 'Couldn’t reach the server',
  authentication: 'Sign-in needs attention',
  discovery: 'Couldn’t load the tool list',
  disconnected: 'The connection closed'
} as const

export function ConnectionHealth({ status }: { status: McpServerStatus }) {
  const previous = status.lastDiscovery
  if (status.state !== 'error' && !previous) return null
  return <div className="space-y-1 text-[12.5px] leading-relaxed">
    {status.state === 'error' && <div role="alert">
      <p className="font-medium text-danger-fg">{status.stage ? failedStep[status.stage] : 'Connection needs attention'}</p>
      <p className="text-fg-2">{status.message}</p>
    </div>}
    {previous
      ? <p className="text-fg-3">Last successful check · <time dateTime={new Date(previous.at).toISOString()}>{formatFull(previous.at)}</time>
        {status.state !== 'ready' && <> · {plural(previous.toolCount, 'tool')} discovered then</>}
      </p>
      : <p className="text-fg-3">No successful tool check recorded this session.</p>}
    {previous?.limited && <p className="text-fg-3">The server reported more tools than faibots loaded. Counts cover the tools discovered in that check.</p>}
  </div>
}
