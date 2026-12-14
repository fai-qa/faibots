import type { WorkspacePage } from '../../store/ui'
import { DashboardPage, AnalyticsPage } from '../insights/WorkspaceInsights'
import { WorkflowsView } from '../workflows/WorkflowsView'
import { ScheduleView } from './ScheduleView'
import { ContentLibrary } from './ContentLibrary'
import { ThreadsView } from './ThreadsView'
import { MarketplaceView } from '../marketplace/MarketplaceView'
import { HelpView } from './WorkspaceResources'

export function WorkspaceView({ page }: { page: WorkspacePage }) {
  switch (page) {
    case 'dashboard': return <DashboardPage />
    case 'analytics': return <AnalyticsPage />
    case 'workflows': return <WorkflowsView />
    case 'tasks': return <ThreadsView />
    case 'schedules': return <ScheduleView />
    case 'library': return <ContentLibrary />
    case 'marketplace': return <MarketplaceView />
    case 'help': return <HelpView />
  }
}
