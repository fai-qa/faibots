import type { DashboardContent } from './dashboard'

export interface ReportSummary {
  id: string
  title: string
  summary: string
  createdAt: number
  cardCount: number
}

export interface ReportCard {
  title: string
  updatedAt: number
  content: Exclude<DashboardContent, { kind: 'live' }>
  sourceUnavailable?: true
}

export const LAST_SAVED_NOTE = 'Refresh failed. This chart uses the last saved values.'

export interface DashboardReport extends ReportSummary {
  cards: ReportCard[]
}

export interface ReportInvoke {
  'reports:list': { req: void; res: ReportSummary[] }
  'reports:get': { req: { id: string }; res: DashboardReport }
  'reports:publish': { req: {
    requestId: string; title: string; summary: string
    cards: { id: string; updatedAt: number }[]
    useLastSaved?: string[]
  }; res: ReportSummary }
  'reports:remove': { req: { id: string }; res: void }
}

export const REPORT_CHANNELS = ['reports:list', 'reports:get', 'reports:publish', 'reports:remove'] as const
