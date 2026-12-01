import type { Bot } from './domain'
import type { RecipePreview, RecipeTransferOptions } from './recipes'

export interface MarketplaceIdentity {
  id: string
  version: string
  sha256: string
}

export interface MarketplaceEntrySummary extends MarketplaceIdentity {
  name: string
  creator: string
}

export type MarketplaceRequest =
  | { token: string; kind: 'recipe'; entry: MarketplaceEntrySummary; preview: RecipePreview }
  | { token: string; kind: 'error'; message: string }
  | { token: string; kind: 'complete'; name: string; botId: string }

export interface MarketplaceInvoke {
  /** Subscribe before this handshake; requests stay in main until explicitly dismissed. */
  'marketplace:pending': { req: void; res: MarketplaceRequest | null }
  'marketplace:dismiss': { req: { token: string }; res: void }
  'marketplace:import': { req: { token: string; options?: RecipeTransferOptions }; res: Bot }
}

export const MARKETPLACE_CHANNELS = ['marketplace:pending', 'marketplace:dismiss', 'marketplace:import'] as const
