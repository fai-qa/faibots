import { createHash } from 'node:crypto'
import bundledCatalog from '@shared/marketplace-catalog.json'
import type { BotRecipe } from '@shared/domain'
import type { MarketplaceIdentity, MarketplaceEntrySummary } from '@shared/marketplace'
import type { RecipePreview } from '@shared/recipes'

export const MAX_MARKETPLACE_URL_LENGTH = 512
// Retain the original recipes alongside the expanded role collection, with a bounded catalog.
export const MAX_MARKETPLACE_ENTRIES = 128
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const digest = /^[a-f0-9]{64}$/
const version = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})$/
const INVALID_LINK = 'This marketplace link is invalid. Open a current bot link from the faibots marketplace.'

/** Validate the raw spelling before URL normalization can hide paths or encoded separators. */
export function parseMarketplaceUrl(raw: unknown): MarketplaceIdentity {
  if (typeof raw !== 'string' || raw.length > MAX_MARKETPLACE_URL_LENGTH || !raw.startsWith('faibots://marketplace/import?') || /[%\\\s#]/.test(raw)) {
    throw new Error(INVALID_LINK)
  }
  const url = new URL(raw)
  if (url.protocol !== 'faibots:' || url.hostname !== 'marketplace' || url.pathname !== '/import' || url.username || url.password || url.port || url.hash) throw new Error(INVALID_LINK)
  const params = url.searchParams
  const keys = [...params.keys()]
  if (keys.length !== 3 || ['id', 'version', 'sha256'].some(key => params.getAll(key).length !== 1) || keys.some(key => !['id', 'version', 'sha256'].includes(key))) throw new Error(INVALID_LINK)
  const id = params.get('id')!, requestedVersion = params.get('version')!, sha256 = params.get('sha256')!
  if (id.length > 80 || !slug.test(id) || !version.test(requestedVersion) || !digest.test(sha256)) throw new Error(INVALID_LINK)
  return { id, version: requestedVersion, sha256 }
}

export interface CatalogEntry extends MarketplaceEntrySummary { recipe: BotRecipe }

// Browse copy can evolve without changing the bot file addressed by published app links.
const descriptions: Readonly<Record<string, string>> = bundledCatalog.descriptions
const examples: Readonly<Record<string, { prompt: string; result: string }>> = bundledCatalog.examples
const namedEntries = new Map(bundledCatalog.entries.map(entry => [entry.recipe.profile.name, entry]))

export function marketplaceExample(input: unknown, name: string): RecipePreview['example'] {
  const entry = namedEntries.get(name)
  if (!entry || createHash('sha256').update(JSON.stringify(input)).digest('hex') !== entry.sha256) return
  const curated = examples[entry.id]
  if (curated) return { ...curated }
  if (entry.starterPrompt && entry.deliverable) return { prompt: entry.starterPrompt, deliverable: entry.deliverable }
}
export function marketplaceDescription(entry: CatalogEntry): string {
  return (Object.hasOwn(descriptions, entry.id) && descriptions[entry.id]) || entry.recipe.profile.description || ''
}

/** The only recipe source for protocol links is this app's bundled, verified catalog. */
export function createMarketplaceCatalog(input: unknown = bundledCatalog): ReadonlyMap<string, CatalogEntry> {
  const data = input as typeof bundledCatalog
  if (!data || data.format !== 'faibots.marketplace' || data.version !== 1 || !Array.isArray(data.entries) || data.entries.length > MAX_MARKETPLACE_ENTRIES) throw new Error('The bundled marketplace catalog is invalid.')
  const entries = new Map<string, CatalogEntry>()
  for (const entry of data.entries) {
    if (!entry || typeof entry.id !== 'string' || entry.id.length > 80 || !slug.test(entry.id) || typeof entry.version !== 'string' || !version.test(entry.version) || typeof entry.sha256 !== 'string' || !digest.test(entry.sha256) || entries.has(entry.id) || typeof entry.name !== 'string' || !entry.name || entry.name.length > 120 || entry.creator !== 'fai' || !entry.recipe || entry.recipe.format !== 'faibots.bot-recipe' || ![1, 2, 3].includes(entry.recipe.version) || createHash('sha256').update(JSON.stringify(entry.recipe)).digest('hex') !== entry.sha256) throw new Error('The bundled marketplace catalog is invalid.')
    entries.set(entry.id, structuredClone(entry) as CatalogEntry)
  }
  return entries
}

export function resolveMarketplaceEntry(catalog: ReadonlyMap<string, CatalogEntry>, identity: MarketplaceIdentity): CatalogEntry {
  const entry = catalog.get(identity.id)
  if (!entry) throw new Error('This bot is not in this version of faibots. Update the app and open the link again.')
  if (entry.version !== identity.version || entry.sha256 !== identity.sha256) throw new Error('This bot link does not match the bundled version. Update faibots or use a current marketplace link.')
  return entry
}
