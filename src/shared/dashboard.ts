import type { ImportMapping } from './dashboard-csv'
import type { DashboardMove } from './dashboard-order'
import type { z } from 'zod'
import type { cardFields, dashboardContent, layoutAction } from './dashboard-validation'

export const LIVE_CARDS = {
  attention: 'Needs attention',
  schedule: 'Upcoming routines',
  usage: 'Model activity',
  activity: 'Recent work',
  team: 'Your bots',
  tasks: 'Task board'
} as const

export type DashboardContent = z.infer<typeof dashboardContent>
export type CardFields = z.infer<typeof cardFields>
export interface DashboardCard extends CardFields {
  id: string
  wide: boolean
  updatedAt: number
  linkedSource?: { filename: string; lastSuccessfulAt: number; lastAttemptAt: number; error?: string }
  origin?: { botId: string; conversationId: string; turnId: string }
}
export type LayoutAction = z.infer<typeof layoutAction>
export interface LinkedCsvInvoke {
  'dashboard:choose-csv': { req: void; res: { token: string; filename: string; text: string } | null }
  'dashboard:add-linked': { req: { token: string; title: string; mapping: ImportMapping; unit?: string; includeFilterValues: boolean }; res: DashboardCard }
  'dashboard:refresh-linked': { req: { id: string; updatedAt: number }; res: { status: 'updated' | 'unchanged' | 'failed' | 'stale'; message?: string; card?: DashboardCard } }
}
export interface DashboardWorkflowReview {
  workflowId: string
  runId: string
  workflowName: string
  stepName: string
  webhook: boolean
}

export interface DashboardInvoke extends LinkedCsvInvoke {
  'dashboard:list': { req: void; res: DashboardCard[] }
  'dashboard:workflow-reviews': { req: void; res: DashboardWorkflowReview[] }
  'dashboard:add': { req: CardFields; res: DashboardCard }
  'dashboard:edit': { req: { id: string; fields: CardFields }; res: DashboardCard }
  'dashboard:layout': { req: { id: string; action: LayoutAction }; res: void }
  'dashboard:reorder': { req: DashboardMove; res: void }
}
export const DASHBOARD_CHANNELS = ['dashboard:list', 'dashboard:workflow-reviews', 'dashboard:add', 'dashboard:edit', 'dashboard:layout', 'dashboard:reorder', 'dashboard:choose-csv', 'dashboard:add-linked', 'dashboard:refresh-linked'] as const

export const initialDashboardCards = (): DashboardCard[] =>
  (Object.entries(LIVE_CARDS) as [keyof typeof LIVE_CARDS, string][]).filter(([feed]) => feed !== 'tasks').map(([feed, title]) => ({
    id: 'live-' + feed, title, content: { kind: 'live', feed }, wide: feed === 'usage', updatedAt: 0
  }))
