export const TASK_TAG_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet'] as const
export const PR_STATUSES = ['unknown', 'draft', 'open', 'merged', 'closed'] as const
export interface TaskTag { id: string; name: string; color: typeof TASK_TAG_COLORS[number] }
export interface TaskPrReference { id: string; url: string; title: string; number?: number; status: typeof PR_STATUSES[number] }
export interface TaskMetadata { key: string; tags: TaskTag[]; pullRequests: TaskPrReference[] }
export interface TaskMetadataScope { key: string; botId?: string }
export interface TaskMetadataInvoke {
  'activity:tags': { req: void; res: TaskTag[] }
  'activity:save-tag': { req: { id?: string; name: string; color: TaskTag['color'] }; res: TaskTag }
  'activity:delete-tag': { req: { id: string }; res: void }
  'activity:metadata': { req: { keys: string[]; botId?: string }; res: TaskMetadata[] }
  'activity:set-tags': { req: TaskMetadataScope & { tagIds: string[]; expectedTagIds: string[] }; res: TaskMetadata }
  'activity:change-tag': { req: TaskMetadataScope & { tagId: string; selected: boolean }; res: TaskMetadata }
  'activity:save-pr': { req: TaskMetadataScope & { reference: Omit<TaskPrReference, 'id'> & { id?: string } }; res: TaskMetadata }
  'activity:delete-pr': { req: TaskMetadataScope & { id: string }; res: TaskMetadata }
}
export const TASK_METADATA_CHANNELS = ['activity:tags', 'activity:save-tag', 'activity:delete-tag', 'activity:metadata', 'activity:change-tag',
  'activity:set-tags', 'activity:save-pr', 'activity:delete-pr'] as const
