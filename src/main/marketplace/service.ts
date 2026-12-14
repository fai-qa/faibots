import { randomUUID } from 'node:crypto'
import type { AppSettings, Bot } from '@shared/domain'
import type { MarketplaceRequest } from '@shared/marketplace'
import type { RecipeTransferOptions } from '@shared/recipes'
import type { RecipeService } from '../contracts'
import { createMarketplaceCatalog, marketplaceListing, parseMarketplaceUrl, resolveMarketplaceEntry, type CatalogEntry } from './catalog'

export const MAX_MARKETPLACE_PENDING = 8
const MAX_COMPLETED_TOKENS = 64
type Pending = { token: string; key: string; entry?: CatalogEntry; error?: string; reviewed?: boolean; result?: Bot }

export function createMarketplaceHandoff(deps: {
  recipes: () => RecipeService
  notify: () => void
  focus: () => void
  imported: () => void
  catalog?: ReadonlyMap<string, CatalogEntry>
}) {
  // Catalog errors become visible handoff errors without preventing the desktop app from starting.
  let catalog: ReadonlyMap<string, CatalogEntry> | undefined
  try { catalog = deps.catalog ?? createMarketplaceCatalog() } catch { /* reported upon a link */ }
  const queue: Pending[] = []
  const completed = new Map<string, Bot>()
  let rendererReady = false
  const changed = () => { if (rendererReady) deps.notify() }
  const checkToken = (token: unknown): string => {
    if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/.test(token)) throw new Error('Invalid marketplace request.')
    return token
  }

  const acceptUrl = (raw: unknown): void => {
    let entry: CatalogEntry | undefined, error: string | undefined
    try {
      const identity = parseMarketplaceUrl(raw)
      if (!catalog) throw new Error('The bundled marketplace catalog could not be verified. Reinstall or update faibots.')
      entry = resolveMarketplaceEntry(catalog, identity)
    } catch (cause) { error = cause instanceof Error ? cause.message : 'This marketplace link is invalid.' }
    const key = entry ? `${entry.id}@${entry.version}:${entry.sha256}` : `error:${error}`
    deps.focus()
    if (queue.some(item => item.key === key)) return
    if (queue.length >= MAX_MARKETPLACE_PENDING - 1) {
      if (!queue.some(item => item.key === 'overflow')) queue.push({ token: randomUUID(), key: 'overflow', error: 'Too many marketplace links are waiting. Finish or cancel these reviews, then open the remaining links again.' })
    } else queue.push({ token: randomUUID(), key, entry, error })
    changed()
  }
  return {
    acceptUrl,
    listRecipes(origins?: AppSettings['marketplaceOrigins']) {
      if (!catalog) throw new Error('The bundled catalog could not be verified. Update or reinstall faibots.')
      const listings = new Map(Array.from(catalog.values(), entry => [entry.id, marketplaceListing(entry)]))
      for (const [botId, origin] of Object.entries(origins ?? {})) {
        const item = listings.get(origin.id)
        if (item) (item.installs ??= []).push({ botId, version: origin.version })
      }
      return [...listings.values()]
    },
    reviewRecipe(id: string) {
      const entry = catalog?.get(id)
      if (!entry) throw new Error('This bot is unavailable in this version of faibots.')
      acceptUrl('faibots://marketplace/import?' + new URLSearchParams({ id: entry.id, version: entry.version, sha256: entry.sha256 }))
    },
    acceptArgv(argv: readonly string[]): void {
      // Other application arguments are not link candidates and never become recipe paths.
      for (const arg of argv) if (/^faibots:/i.test(arg)) acceptUrl(arg)
    },
    rendererUnavailable(): void { rendererReady = false },
    pending(): MarketplaceRequest | null {
      rendererReady = true
      const next = queue[0]
      if (!next) return null
      if (next.result) return { token: next.token, kind: 'complete', name: next.result.name, botId: next.result.id }
      if (next.error) return { token: next.token, kind: 'error', message: next.error }
      const entry = next.entry!
      try {
        const preview = deps.recipes().previewRecipe(entry.recipe)
        next.reviewed = true
        return structuredClone({ token: next.token, kind: 'recipe', entry: { id: entry.id, version: entry.version, sha256: entry.sha256, name: entry.name, creator: entry.creator }, preview })
      } catch {
        return { token: next.token, kind: 'error', message: 'This bot could not be reviewed. Update faibots and try again.' }
      }
    },
    dismiss(rawToken: unknown): void {
      const token = checkToken(rawToken)
      if (queue[0]?.token === token) { queue.shift(); changed(); return }
      // A retry of the old dismissal cannot cancel a newer review.
      if (queue.some(item => item.token === token)) throw new Error('Finish the current marketplace review first.')
    },
    importRecipe(rawToken: unknown, options?: RecipeTransferOptions): Bot {
      const token = checkToken(rawToken)
      const previous = completed.get(token)
      if (previous) return structuredClone(previous)
      const next = queue[0]
      if (!next || next.token !== token || !next.entry || !next.reviewed) throw new Error('Review this marketplace bot before importing it. Open the link again if the review was cancelled.')
      // Existing recipe import revalidates local connector availability and permission defaults.
      // It is synchronous and rolls back on failure; failed attempts retain this review for retry.
      const bot = deps.recipes().importRecipe(next.entry.recipe, options)
      next.result = structuredClone(bot)
      completed.set(token, structuredClone(bot))
      if (completed.size > MAX_COMPLETED_TOKENS) completed.delete(completed.keys().next().value!)
      deps.imported()
      return bot
    }
  }
}

export type MarketplaceHandoff = ReturnType<typeof createMarketplaceHandoff>
