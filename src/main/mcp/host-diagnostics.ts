import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js'
import { SseError } from '@modelcontextprotocol/sdk/client/sse.js'
import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { McpConnectionStage, McpServerConfig } from '@shared/domain'

/** Only locally authored messages can cross the IPC boundary. SDK errors can carry whole response bodies. */
export class ConnectionFailure extends Error {
  constructor(readonly stage: McpConnectionStage, message: string) {
    super(message)
  }
}

export function httpStatus(error: unknown): number | undefined {
  if (error instanceof UnauthorizedError) return 401
  if (error instanceof StreamableHTTPError || error instanceof SseError) return error.code
}

export function connectionFailure(server: McpServerConfig, stage: McpConnectionStage, error: unknown): ConnectionFailure {
  if (error instanceof ConnectionFailure) return error
  const status = httpStatus(error)
  if (status === 401 || status === 403) {
    const detail = status === 401 ? 'The service requires valid credentials (HTTP 401).' : 'The service denied access (HTTP 403).'
    const action = server.authMode === 'oauth' ? 'Sign in again and check the access you granted.' : 'Check the connection credentials and their permissions.'
    return new ConnectionFailure('authentication', detail + ' ' + action)
  }
  if (status === 404) return new ConnectionFailure(stage, 'The service could not find this endpoint (HTTP 404). Check the server URL in Manage connection.')
  if (status === 429) return new ConnectionFailure(stage, 'The service is rate limiting requests (HTTP 429). Wait a moment, then retry.')
  if (status !== undefined && status >= 500 && status <= 599) {
    return new ConnectionFailure(stage, 'The service reported a server error. Check its availability and retry.')
  }
  if (stage === 'discovery') {
    return new ConnectionFailure(stage, 'The connection opened, but its tool list could not be loaded. Check tool access on the server and retry.')
  }
  if (server.transport === 'stdio') {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code === 'ENOENT') return new ConnectionFailure(stage, 'The command or working directory was not found. Check both in Manage connection.')
    if (code === 'EACCES' || code === 'EPERM') return new ConnectionFailure(stage, 'Permission to launch the command was denied. Check its permissions and working directory.')
    return new ConnectionFailure(stage, 'The local server could not start an MCP session. Check the command, arguments and working directory, then retry.')
  }
  return new ConnectionFailure(stage, 'The service could not open an MCP session. Check the server URL, network connection and service availability, then retry.')
}
