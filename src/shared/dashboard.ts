import type { z } from 'zod'
import type { cardFields, dashboardContent, layoutAction } from './dashboard-validation'

export const LIVE_CARDS = {
  attention: 'Needs attention',
  schedule: 'Upcoming routines',
  usage: 'Model activity',
  activity: 'Recent work',
  team: 'Your bots'
} as const

export type DashboardContent = z.infer<typeof dashboardContent>
export type CardFields = z.infer<typeof cardFields>
export interface DashboardCard extends CardFields {
  id: string
  wide: boolean
  updatedAt: number
  origin?: { botId: string; conversationId: string; turnId: string }
}
export type LayoutAction = z.infer<typeof layoutAction>
export interface DashboardInvoke {
  'dashboard:list': { req: void; res: DashboardCard[] }
  'dashboard:add': { req: CardFields; res: DashboardCard }
  'dashboard:edit': { req: { id: string; fields: CardFields }; res: DashboardCard }
  'dashboard:layout': { req: { id: string; action: LayoutAction }; res: void }
}
export const DASHBOARD_CHANNELS = ['dashboard:list', 'dashboard:add', 'dashboard:edit', 'dashboard:layout'] as const

export const initialDashboardCards = (): DashboardCard[] =>
  (Object.entries(LIVE_CARDS) as [keyof typeof LIVE_CARDS, string][]).map(([feed, title]) => ({
    id: 'live-' + feed, title, content: { kind: 'live', feed }, wide: feed === 'usage', updatedAt: 0
  }))
