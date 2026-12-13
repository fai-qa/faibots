import type { BotRecipe, PermissionMode } from './domain'

export const MAX_RECIPE_BYTES = 5 * 1024 * 1024

export interface RecipeTransferOptions {
  includeProfileMemory?: boolean
  includeLogMemory?: boolean
  /** Explicit opt-in; imported routine definitions are always disabled. */
  includeRoutines?: boolean
  connectorNames?: string[]
  /** Opaque local preview stamps, in connectorNames order. Never part of a portable recipe. */
  connectorReviews?: string[]
  /** Import can ask or deny, never silently grant permission. */
  permissionOverrides?: Record<string, 'ask' | 'never'>
}

export interface RecipePreview {
  recipe: BotRecipe
  example?: { prompt: string; result?: string; deliverable?: string }
  memory: { profile: number; log: number }
  connectors: Array<{ name: string; status: 'available' | 'missing' | 'disabled' | 'ambiguous'; review?: string }>
  permissions: Array<{ toolName: string; requested: PermissionMode; effective: PermissionMode; locked?: boolean }>
  warnings: string[]
}
