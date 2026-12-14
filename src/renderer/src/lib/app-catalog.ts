import { DIRECT_APPS } from '@shared/direct-apps'
import type { McpServerConfig } from '@shared/domain'
import type { McpRow } from '../store/data'

export function connectionStatus(row: McpRow): string {
  if (!row.server.enabled) return 'Disabled'
  switch (row.status.state) {
    case 'ready': return 'Connected'
    case 'starting': return 'Connecting'
    case 'error': return 'Check setup'
    default: return 'Enabled'
  }
}

export const APP_CATEGORIES = ['All apps', 'Communication', 'Documents', 'Design', 'Planning', 'Development', 'Web'] as const
export type AppCategory = typeof APP_CATEGORIES[number]
export interface AppListing {
  id: string
  name: string
  category: AppCategory
  description: string
  example: string
  route: 'composio' | 'browser' | 'direct'
  icon: 'mail' | 'message' | 'folder' | 'sheet' | 'presentation' | 'design' | 'notebook' | 'calendar' | 'code' | 'board' | 'globe'
}

// Curated discovery entries, not a claim that any upstream account is connected.
export const APP_CATALOG: AppListing[] = [
  { id: 'gmail', name: 'Gmail', category: 'Communication', description: 'Find the email context behind a task and prepare a reply.', example: 'Find the emails I choose for this task. Ask before sending or changing anything.', route: 'composio', icon: 'mail' },
  { id: 'slack', name: 'Slack', category: 'Communication', description: 'Bring selected team conversations into your work.', example: 'Connect my Slack and help me summarize a channel I choose. Ask before posting.', route: 'composio', icon: 'message' },
  { id: 'google-drive', name: 'Google Drive', category: 'Documents', description: 'Work with the documents and project files you authorize.', example: 'Help me find documents for this project; ask before changing files.', route: 'composio', icon: 'folder' },
  {
    id: 'google-sheets', name: 'Google Sheets', category: 'Documents', route: 'composio', icon: 'sheet',
    description: 'Use spreadsheet values in a calculation, comparison or report.',
    example: 'Use Google Sheets to read the range I choose. Summarize what the values show and identify missing data. Ask before editing the sheet.'
  },
  {
    id: 'google-slides', name: 'Google Slides', category: 'Documents', route: 'composio', icon: 'presentation',
    description: 'Read a presentation and prepare feedback or draft slide copy.',
    example: 'Use Google Slides to read the presentation I choose. Draft notes on its main message and any missing evidence. Ask before editing the deck.'
  },
  { id: 'notion', name: 'Notion', category: 'Documents', description: 'Use workspace notes to prepare a brief or next steps.', example: 'Review a Notion page I choose. Ask before editing.', route: 'composio', icon: 'notebook' },
  {
    id: 'figma', name: 'Figma', category: 'Design', route: 'composio', icon: 'design',
    description: 'Bring a selected design file or its components into a review.',
    example: 'Use Figma to read the file I choose. Summarize its main screens and list three review questions. Ask before posting comments.'
  },
  { id: 'google-calendar', name: 'Google Calendar', category: 'Planning', description: 'Review your schedule and prepare a plan around it.', example: 'Review the dates I choose in Google Calendar. Ask before creating or changing events.', route: 'composio', icon: 'calendar' },
  { id: 'linear', name: 'Linear', category: 'Planning', description: 'Use project issues to prepare priorities and updates.', example: 'Summarize a Linear project I choose. Ask before changing issues.', route: 'composio', icon: 'board' },
  { id: 'github', name: 'GitHub', category: 'Development', description: 'Read selected repository issues and pull requests.', example: 'Review the GitHub repository I choose. Ask before posting or changing anything.', route: 'composio', icon: 'code' },
  { id: 'microsoft-learn', name: 'Microsoft Learn', category: 'Development', description: 'Search Microsoft documentation and find tested examples.', example: 'Find the Microsoft setup guide for a task I describe and cite the relevant section.', route: 'direct', icon: 'notebook' },
  { id: 'browser', name: 'Browser', category: 'Web', description: 'Read pages and work through browser tasks on your computer.', example: 'Use the Browser connection to review the website I give you. Ask before submitting forms or making changes.', route: 'browser', icon: 'globe' }
]

export function filterApps(query: string, category: AppCategory): AppListing[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return APP_CATALOG.filter((app) => (category === 'All apps' || app.category === category) && terms.every((term) => `${app.name} ${app.category} ${app.description} ${app.route} ${DIRECT_APPS.some(entry => entry.id === app.id) ? 'direct mcp' : ''}`.toLowerCase().includes(term)))
}

export const COMPOSIO_URL = 'https://connect.composio.dev/mcp'
export function isComposioConnection(server: Pick<McpServerConfig, 'transport' | 'url'>): boolean {
  if (server.transport !== 'http' || !server.url) return false
  try { return new URL(server.url).href.replace(/\/$/, '') === COMPOSIO_URL } catch { return false }
}

export function safeConnectionLabel(server: Pick<McpServerConfig, 'transport' | 'url'>): string {
  if (server.transport === 'stdio') return 'Runs on your computer'
  try { return new URL(server.url ?? '').hostname || 'Remote connection' } catch { return 'Remote connection' }
}
