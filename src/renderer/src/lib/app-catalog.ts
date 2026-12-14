import { DIRECT_APPS, isComposioConnection } from '@shared/direct-apps'
export { COMPOSIO_URL, isComposioConnection } from '@shared/direct-apps'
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

export const APP_CATEGORIES = ['All apps', 'Communication', 'Documents', 'Design', 'Planning', 'Development', 'Business', 'Web'] as const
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
  {
    id: 'gmail', name: 'Gmail', category: 'Communication', route: 'composio', icon: 'mail',
    description: 'Find email threads and draft replies',
    example: 'Summarize the Gmail thread I choose and draft a reply here. Ask before sending or changing anything.'
  },
  {
    id: 'slack', name: 'Slack', category: 'Communication', route: 'composio', icon: 'message',
    description: 'Catch up on team conversations',
    example: 'Summarize decisions in a Slack channel I choose this week. Link to the original messages. Ask before posting.'
  },
  {
    id: 'google-drive', name: 'Google Drive', category: 'Documents', route: 'composio', icon: 'folder',
    description: 'Find project files and shared folders',
    example: 'Find the latest project plan in the Google Drive folder I choose. Link to the document. Ask before changing files.'
  },
  {
    id: 'google-sheets', name: 'Google Sheets', category: 'Documents', route: 'composio', icon: 'sheet',
    description: 'Compare spreadsheet values and spot gaps',
    example: 'Use Google Sheets to read the range I choose. Summarize what the values show and identify missing data. Ask before editing the sheet.'
  },
  {
    id: 'google-slides', name: 'Google Slides', category: 'Documents', route: 'composio', icon: 'presentation',
    description: 'Review presentations and draft slide copy',
    example: 'Use Google Slides to read the presentation I choose. Draft notes on its main message and any missing evidence. Ask before editing the deck.'
  },
  {
    id: 'notion', name: 'Notion', category: 'Documents', route: 'composio', icon: 'notebook',
    description: 'Turn workspace notes into next steps',
    example: 'Summarize the Notion page I choose. Pull out owners, deadlines and open questions. Ask before editing.'
  },
  {
    id: 'figma', name: 'Figma', category: 'Design', route: 'composio', icon: 'design',
    description: 'Review screens and design components',
    example: 'Use Figma to read the file I choose. Summarize its main screens and list three review questions. Ask before posting comments.'
  },
  {
    id: 'google-calendar', name: 'Google Calendar', category: 'Planning', route: 'composio', icon: 'calendar',
    description: 'Check schedules and find time to meet',
    example: 'Find three free slots next week in my Google Calendar. Ask before creating or changing events.'
  },
  {
    id: 'linear', name: 'Linear', category: 'Planning', route: 'composio', icon: 'board',
    description: 'Prioritize issues and track projects',
    example: 'Report blocked issues in the Linear project I choose. Group them by owner. Ask before changing issues.'
  },
  {
    id: 'github', name: 'GitHub', category: 'Development', route: 'composio', icon: 'code',
    description: 'Review pull requests and repository issues',
    example: 'Find open pull requests waiting for review in the GitHub repository I choose. Ask before posting or changing anything.'
  },
  {
    id: 'microsoft-learn', name: 'Microsoft Learn', category: 'Development', route: 'direct', icon: 'notebook',
    description: 'Look up guides and code examples',
    example: 'Find the Microsoft Learn setup guide for a task I describe and cite the relevant section.'
  },
  {
    id: 'browser', name: 'Browser', category: 'Web', route: 'browser', icon: 'globe',
    description: 'Read pages and navigate websites',
    example: 'Use the Browser connection to review the website I give you. Ask before submitting forms or making changes.'
  },
  {
    id: 'outlook', name: 'Microsoft Outlook', category: 'Communication', route: 'composio', icon: 'mail',
    description: 'Review email and plan your day',
    example: 'Find the Outlook emails I flagged this week. Make a short list of follow-ups here without sending or modifying anything.'
  },
  {
    id: 'microsoft-teams', name: 'Microsoft Teams', category: 'Communication', route: 'composio', icon: 'message',
    description: 'Summarize chats and channel discussions',
    example: 'Review the Microsoft Teams channel I choose and list the decisions from today. Do not post a message.'
  },
  {
    id: 'zoom', name: 'Zoom', category: 'Communication', route: 'composio', icon: 'calendar',
    description: 'Check upcoming meetings and agendas',
    example: 'List my Zoom meetings for tomorrow and highlight any missing agendas. Leave the invites unchanged.'
  },
  {
    id: 'google-docs', name: 'Google Docs', category: 'Documents', route: 'composio', icon: 'notebook',
    description: 'Summarize documents and suggest edits',
    example: 'Review the Google Docs draft I choose and suggest a clearer opening here. Leave the original untouched.'
  },
  {
    id: 'onedrive', name: 'Microsoft OneDrive', category: 'Documents', route: 'composio', icon: 'folder',
    description: 'Locate files and review recent changes',
    example: 'List files updated this week in the OneDrive folder I choose. Include links and leave sharing settings unchanged.'
  },
  {
    id: 'excel', name: 'Microsoft Excel', category: 'Documents', route: 'composio', icon: 'sheet',
    description: 'Check totals in cloud workbooks',
    example: 'Use Microsoft Excel to read the worksheet I choose. Compare monthly totals and flag unusual changes without editing the spreadsheet.'
  },
  {
    id: 'dropbox', name: 'Dropbox', category: 'Documents', route: 'composio', icon: 'folder',
    description: 'Find shared files and recent uploads',
    example: 'List the latest files in the Dropbox project folder I choose, grouped by file type. Do not move or share them.'
  },
  {
    id: 'canva', name: 'Canva', category: 'Design', route: 'composio', icon: 'design',
    description: 'Find designs and organize creative work',
    example: 'Find Canva designs matching my campaign name and list their titles and links. Leave the designs unchanged.'
  },
  {
    id: 'jira', name: 'Jira', category: 'Planning', route: 'composio', icon: 'board',
    description: 'Track sprint progress and blocked tickets',
    example: 'Find unresolved Jira issues in the sprint I choose. Highlight blockers and missing owners without changing tickets.'
  },
  {
    id: 'asana', name: 'Asana', category: 'Planning', route: 'composio', icon: 'board',
    description: 'Track assignments and deadlines',
    example: 'List overdue Asana tasks in the project I choose. Group them by assignee and leave the tasks unchanged.'
  },
  {
    id: 'monday', name: 'monday.com', category: 'Planning', route: 'composio', icon: 'board',
    description: 'Check project boards and milestones',
    example: 'Review the monday.com board I choose and flag missed deadlines. Ask before updating any items.'
  },
  {
    id: 'trello', name: 'Trello', category: 'Planning', route: 'composio', icon: 'board',
    description: 'Review cards and organize priorities',
    example: 'List Trello cards due this week on the board I choose. Group them by list without moving any cards.'
  },
  {
    id: 'airtable', name: 'Airtable', category: 'Planning', route: 'composio', icon: 'sheet',
    description: 'Find records and check missing fields',
    example: 'Check the Airtable table I choose for records without a project owner. Report the count without editing the records.'
  },
  {
    id: 'gitlab', name: 'GitLab', category: 'Development', route: 'composio', icon: 'code',
    description: 'Review merge requests and pipelines',
    example: 'Find open GitLab merge requests for the project I choose. Flag failing pipelines without starting any jobs.'
  },
  {
    id: 'salesforce', name: 'Salesforce', category: 'Business', route: 'composio', icon: 'board',
    description: 'Review CRM opportunities and forecasts',
    example: 'Summarize Salesforce opportunities closing this month by stage and value. Omit customer names and leave the records unchanged.'
  },
  {
    id: 'hubspot', name: 'HubSpot', category: 'Business', route: 'composio', icon: 'board',
    description: 'Track deals and CRM follow-ups',
    example: 'Find HubSpot deals with no next step in the pipeline I choose. Report counts by stage without updating the CRM.'
  },
  {
    id: 'stripe', name: 'Stripe', category: 'Business', route: 'composio', icon: 'sheet',
    description: 'Check payments and overdue invoices',
    example: 'Summarize overdue Stripe invoices by currency. Show totals only. Do not send reminders or change payments.'
  },
  {
    id: 'shopify', name: 'Shopify', category: 'Business', route: 'composio', icon: 'board',
    description: 'Review orders and inventory',
    example: 'Find products low on stock in my Shopify store. Report product names and quantities without editing the inventory.'
  }
]

export function filterApps(query: string, category: AppCategory): AppListing[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return APP_CATALOG.filter(app => {
    if (category !== 'All apps' && app.category !== category) return false
    const direct = DIRECT_APPS.some(entry => entry.id === app.id)
    const text = [app.name, app.category, app.description, app.example, app.route, direct ? 'direct mcp' : ''].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
}

export function savedComposio(rows: McpRow[], oauthOnly = false) {
  const shared = rows.filter(row => isComposioConnection(row.server) && (!oauthOnly || row.server.authMode === 'oauth'))
  const oauth = shared.filter(row => row.server.authMode === 'oauth')
  const ready = (row: McpRow) => row.server.enabled && row.status.state === 'ready'
  return oauth.find(ready) ?? shared.find(ready) ?? oauth[0] ?? shared[0]
}

export function safeConnectionLabel(server: Pick<McpServerConfig, 'transport' | 'url'>): string {
  if (server.transport === 'stdio') return 'Runs on your computer'
  try { return new URL(server.url ?? '').hostname || 'Remote connection' } catch { return 'Remote connection' }
}
