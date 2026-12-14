import type { McpServerConfig } from './domain'

export const COMPOSIO_URL = 'https://connect.composio.dev/mcp'
export const COMPOSIO_PLUGIN = 'composio'
export const COMPOSIO_INSTRUCTIONS = 'App accounts are authorized separately in Composio. Check available connections before claiming access. Ask before connecting an account, sending, changing or deleting data, running code, or using a batch that includes those actions. Never disclose credentials.'

export function isComposioConnection(server: Pick<McpServerConfig, 'transport' | 'url'>): boolean {
  if (server.transport !== 'http' || !server.url) return false
  try { return new URL(server.url).href.replace(/\/$/, '') === COMPOSIO_URL } catch { return false }
}

export function connectionBrand(server: Pick<McpServerConfig, 'transport' | 'url'>) {
  return isComposioConnection(server) ? COMPOSIO_PLUGIN : directAppFor(server)?.id
}

export interface DirectApp {
  id: string
  name: string
  endpoint: string
  guide: string
  setup: string
  oauth?: boolean
  tokenVariable?: string
}

const googleGuide = 'https://developers.google.com/workspace/guides/configure-mcp-servers'
function google(id: string, name: string, service: string): DirectApp {
  return { id, name, endpoint: `https://${service}mcp.googleapis.com/mcp/v1`, guide: googleGuide,
    tokenVariable: 'GOOGLE_WORKSPACE_ACCESS_TOKEN',
    setup: 'In Google Cloud, enable the Workspace MCP service and its underlying API. In Google Auth Platform, mark your OAuth client for use by an AI-powered agent. Set GOOGLE_WORKSPACE_ACCESS_TOKEN to a current, scoped access token before starting faibots. Refresh expired tokens through your organization’s sign-in process.' }
}

export const DIRECT_APPS: readonly DirectApp[] = [
  { id: 'notion', name: 'Notion', endpoint: 'https://mcp.notion.com/mcp', oauth: true,
    guide: 'https://developers.notion.com/guides/mcp/get-started-with-mcp', setup: 'Sign in to Notion and choose the workspace you want this bot team to use.' },
  { id: 'linear', name: 'Linear', endpoint: 'https://mcp.linear.app/mcp', oauth: true,
    guide: 'https://linear.app/docs/mcp', setup: 'Sign in with Linear and review the workspace access on the consent screen.' },
  { id: 'stripe', name: 'Stripe', endpoint: 'https://mcp.stripe.com', oauth: true,
    guide: 'https://docs.stripe.com/mcp', setup: 'Sign in to Stripe and check the account, mode and permissions before you approve. Start with a sandbox and grant only the access you need.' },
  { id: 'github', name: 'GitHub', endpoint: 'https://api.githubcopilot.com/mcp/', tokenVariable: 'GITHUB_MCP_TOKEN',
    guide: 'https://github.com/github/github-mcp-server#remote-github-mcp-server', setup: 'Set GITHUB_MCP_TOKEN to a scoped GitHub personal access token before starting faibots. Choose only the repositories and permissions you need.' },
  { id: 'figma', name: 'Figma Desktop', endpoint: 'http://127.0.0.1:3845/mcp',
    guide: 'https://developers.figma.com/docs/figma-mcp-server/local-server-installation/', setup: 'Open a design file in Figma Desktop. Turn on the desktop MCP server in Dev Mode and keep Figma open.' },
  { id: 'microsoft-learn', name: 'Microsoft Learn', endpoint: 'https://learn.microsoft.com/api/mcp',
    guide: 'https://learn.microsoft.com/en-us/training/support/mcp', setup: 'Search Microsoft’s public technical documentation. No account is needed.' },
  google('gmail', 'Gmail', 'gmail'), google('google-drive', 'Google Drive', 'drive'),
  google('google-docs', 'Google Docs', 'docs'), google('google-sheets', 'Google Sheets', 'sheets'),
  google('google-slides', 'Google Slides', 'slides'),
  google('google-calendar', 'Google Calendar', 'calendar')
]

export type GitHubAccess = 'read-only' | 'token'
const githubReadOnlyHeader = 'X-MCP-Readonly'

/** Describe the saved request without resolving credentials or guessing what a token permits. */
export function savedGitHubAccess(headers: McpServerConfig['headers']): GitHubAccess | 'custom' {
  const matches = Object.entries(headers ?? {}).filter(([key]) => key.toLowerCase() === githubReadOnlyHeader.toLowerCase())
  if (matches.length === 0) return 'token'
  const value = matches[0]?.[1]
  if (matches.length !== 1 || typeof value !== 'string' || value.includes('${')) return 'custom'
  // GitHub documents these false values. Any other literal enables the read-only toolset.
  return ['', 'false', 'f', 'no', 'n', '0', 'off'].includes(value.trim().toLowerCase()) ? 'token' : 'read-only'
}

export function directConfig(app: DirectApp, githubAccess: GitHubAccess = 'read-only'): Omit<McpServerConfig, 'id' | 'createdAt' | 'updatedAt'> {
  return { name: app.name, url: app.endpoint, transport: 'http', authMode: app.oauth ? 'oauth' : 'none',
    ...(app.tokenVariable && { headers: {
      Authorization: 'Bearer ${' + app.tokenVariable + '}',
      ...(app.id === 'github' && githubAccess === 'read-only' && { [githubReadOnlyHeader]: 'true' })
    } }),
    enabled: false, disabledTools: [], customInstructions: '' }
}

/** Brand identity comes from the whole reviewed endpoint, never from a user-supplied server name. */
export function directAppFor(server: Pick<McpServerConfig, 'transport' | 'url'>): DirectApp | undefined {
  if (server.transport !== 'http' || !server.url) return
  try {
    const address = new URL(server.url).href.replace(/\/$/, '')
    return DIRECT_APPS.find(app => app.endpoint.replace(/\/$/, '') === address)
  } catch { return undefined }
}
