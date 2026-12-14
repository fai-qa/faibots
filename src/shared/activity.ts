export const ACTIVITY_KINDS = ['work', 'turn', 'action', 'assignment', 'routine', 'workflow'] as const
export const ACTIVITY_STATUSES = ['active', 'attention', 'completed', 'cancelled'] as const
export type ActivityKind = typeof ACTIVITY_KINDS[number]
export type ActivityStatus = typeof ACTIVITY_STATUSES[number]

export interface ActivityRecord {
  key: string
  id: string
  kind: ActivityKind
  botId?: string
  conversationId?: string
  workflow?: { id: string; revision: number; origin: 'test' | 'webhook' | 'manual' }
  title: string
  summary: string
  state: string
  status: ActivityStatus
  updatedAt: number
}

export interface ActivityQuery {
  /** Global history only. Dashboard reviews and per-bot records remain separate. */
  includeWorkflowRuns?: boolean
  botId?: string
  kind?: ActivityKind
  status?: ActivityStatus
  tagId?: string
  search?: string
  limit?: number
  before?: { at: number; key: string }
}

export interface ActivityPage {
  records: ActivityRecord[]
  before?: { at: number; key: string }
}

export interface ActivityInvoke {
  'activity:list': { req: ActivityQuery; res: ActivityPage }
}
