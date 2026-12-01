/** Public OAuth status only. Credentials and authorization URLs never cross IPC. */
export interface ConnectorAuthStatus {
  state: 'not-connected' | 'signed-in' | 'connecting' | 'error'
  canSignIn: boolean
  message?: string
}

export interface ConnectorAuthInvoke {
  'mcp:auth-status': { req: { id: string }; res: ConnectorAuthStatus }
  'mcp:authorize': { req: { id: string }; res: ConnectorAuthStatus }
  'mcp:cancel-auth': { req: { id: string }; res: void }
  'mcp:disconnect': { req: { id: string }; res: ConnectorAuthStatus }
}

export const CONNECTOR_AUTH_CHANNELS = ['mcp:auth-status', 'mcp:authorize', 'mcp:cancel-auth', 'mcp:disconnect'] as const
