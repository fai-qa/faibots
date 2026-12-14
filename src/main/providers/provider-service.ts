// ProviderService: model providers the user configured, their keys (write-only, kept in the
// secret vault), connection tests that report the billing route, and live model lists.
// The runtime also asks it to resolve a bot's ModelRoute and to build model adapters.

import { tmpdir } from 'node:os'
import type { ModelInfo, ModelRoute, ProviderConfig } from '@shared/domain'
import type { ProviderTestResult, SaveProviderRequest } from '@shared/ipc'
import type { EventBus, ProviderService, SecretVault, Store } from '../contracts'
import { createAiSdkAdapter, languageModelFactory, type AiSdkKind, type LanguageModelFactory } from './ai-sdk'
import { createAnthropicAdapter, createAnthropicClient, describeAnthropicError, type AnthropicClientLike } from './anthropic'
import { DEFAULT_ANTHROPIC_MODEL, DEFAULT_MODEL_ALIAS, baseUrlOf, billingRoute, kindInfo, resolveModelId, type EngineKind } from './catalog'
import { listCodexModels, probeClaudeCode, probeCodex, type ClaudeCodeStatus, type CodexStatus } from './external'
import {
  CODEX_MODELS,
  LIST_TIMEOUT_MS,
  claudeCodeModelList,
  listAnthropicModels,
  listGoogleModels,
  listOpenAiStyleModels,
  modelsUrlBase,
  type AnthropicModelsClient,
  type ListedModel
} from './models'
import { ProviderError, type ModelAdapter } from './types'
import { ModelCatalogUnavailable } from './model-preferences'

const MODEL_CACHE_MS = 10 * 60_000

export interface ResolvedRoute {
  provider: ProviderConfig
  modelId: string
  effort?: ModelRoute['effort']
  speed?: ModelRoute['speed']
  engine: EngineKind
}

/** What the runtime needs on top of the IPC-facing ProviderService. */
export interface RuntimeProviders extends ProviderService {
  /** The provider and model behind a bot's route. Throws a ProviderError the user can act on. */
  resolve(route: ModelRoute): ResolvedRoute
  /** A native-engine adapter (anthropic, openai, google, xai, openai-compatible). */
  adapterFor(provider: ProviderConfig, beforeRequest?: () => void): ModelAdapter
  /** A background lookup can reuse a brief failure cooldown. User-triggered requests can retry immediately. */
  models(id: string, options?: { background: boolean }): Promise<ModelInfo[]>
  /** Listed details of one model (context window…), from a cached list; undefined when unknown. */
  modelInfo(providerId: string, modelId: string): Promise<ListedModel | undefined>
  /** The stored key of a provider (main process only; never sent to the renderer or logged). */
  apiKey(providerId: string): string | undefined
}

export interface ProviderServiceDeps {
  store: Pick<Store, 'providers'>
  secrets: Pick<SecretVault, 'getProviderKey' | 'setProviderKey'>
  bus: EventBus
  fetch?: typeof fetch
  anthropicClient?: (opts: { apiKey: string; baseUrl?: string; fetch?: typeof fetch }) => AnthropicClientLike & AnthropicModelsClient
  languageModel?: (opts: { kind: AiSdkKind; apiKey?: string; baseUrl: string; fetch?: typeof fetch }) => LanguageModelFactory
  codexModels?: () => Promise<ModelInfo[]>
  probes?: {
    claudeCode(): Promise<ClaudeCodeStatus>
    codex(hasStoredKey: boolean): Promise<CodexStatus>
  }
}

const strip = (m: ListedModel): ModelInfo => {
  const { anthropic: _caps, ...info } = m
  return info
}

export function createProviderService(deps: ProviderServiceDeps): RuntimeProviders {
  const fetchImpl = deps.fetch ?? globalThis.fetch
  const makeAnthropic = deps.anthropicClient ?? createAnthropicClient
  const makeLanguageModel = deps.languageModel ?? languageModelFactory
  const probes = deps.probes ?? {
    claudeCode: () => probeClaudeCode({ cwd: tmpdir() }),
    codex: (hasStoredKey: boolean) => probeCodex({ hasStoredKey })
  }
  const cache = new Map<string, { at: number; models: ListedModel[] }>()
  const failedCatalogs = new Map<string, { retryAt: number; error: ModelCatalogUnavailable }>()
  const catalogRevision = new Map<string, symbol>()
  const invalidateCatalog = (id: string) => {
    catalogRevision.set(id, Symbol())
    cache.delete(id)
    failedCatalogs.delete(id)
  }

  const changed = () => deps.bus.emit('providers:changed', { at: Date.now() })

  const getProvider = (id: string): ProviderConfig => {
    const provider = deps.store.providers.get(id)
    if (!provider) throw new ProviderError('That model provider no longer exists.')
    return provider
  }

  const keyOf = (provider: ProviderConfig): string | undefined => {
    if (!provider.hasApiKey) return undefined
    return deps.secrets.getProviderKey(provider.id) || undefined
  }

  const requireKey = (provider: ProviderConfig): string => {
    const key = keyOf(provider)
    if (!key) throw new ProviderError(`${provider.label} has no API key. Add one in Settings → Models.`)
    return key
  }

  const anthropicClientFor = (provider: ProviderConfig, transport?: typeof fetch) =>
    makeAnthropic({ apiKey: requireKey(provider), baseUrl: baseUrlOf(provider), ...(transport && { fetch: transport }) })

  /** Fetch the provider's own model list (no caching). */
  const fetchModels = async (provider: ProviderConfig): Promise<ListedModel[]> => {
    const signal = AbortSignal.timeout(LIST_TIMEOUT_MS)
    switch (provider.kind) {
      case 'anthropic':
        try {
          return await listAnthropicModels(anthropicClientFor(provider), signal)
        } catch (err) {
          throw describeAnthropicError(err)
        }
      case 'openai':
      case 'xai':
        return listOpenAiStyleModels({
          fetch: fetchImpl,
          baseUrl: modelsUrlBase(provider),
          apiKey: requireKey(provider),
          filterChat: provider.kind === 'openai',
          signal
        })
      case 'openai-compatible':
        return listOpenAiStyleModels({ fetch: fetchImpl, baseUrl: modelsUrlBase(provider), apiKey: keyOf(provider), filterChat: false, signal })
      case 'google':
        return listGoogleModels({ fetch: fetchImpl, baseUrl: modelsUrlBase(provider), apiKey: requireKey(provider), signal })
      case 'claude-code': {
        const status = await probes.claudeCode()
        if (!status.ok && status.models.length === 0) throw new ProviderError(status.message)
        return claudeCodeModelList(status.models)
      }
      case 'codex':
        return provider.hasApiKey || provider.baseUrl ? CODEX_MODELS : [...CODEX_MODELS, ...await (deps.codexModels ?? listCodexModels)()]
    }
  }

  const cachedModels = async (provider: ProviderConfig, background: boolean): Promise<ListedModel[]> => {
    const hit = cache.get(provider.id)
    if (hit && Date.now() - hit.at < MODEL_CACHE_MS) return hit.models
    const failed = failedCatalogs.get(provider.id)
    if (background && failed && Date.now() < failed.retryAt) throw failed.error
    const revision = catalogRevision.get(provider.id)
    let models: ListedModel[]
    try {
      models = await fetchModels(provider)
    } catch (cause) {
      if (revision !== catalogRevision.get(provider.id)) throw new ProviderError('The model provider changed. Open its model list again.')
      const error = new ModelCatalogUnavailable(cause instanceof Error ? cause.message : 'The provider model list is unavailable.')
      failedCatalogs.set(provider.id, { retryAt: Date.now() + 60_000, error })
      throw error
    }
    if (revision !== catalogRevision.get(provider.id)) throw new ProviderError('The model provider changed. Open its model list again.')
    failedCatalogs.delete(provider.id)
    cache.set(provider.id, { at: Date.now(), models })
    return models
  }

  const capabilitiesFor = (providerId: string) => (modelId: string) =>
    cache.get(providerId)?.models.find((m) => m.id === modelId)?.anthropic

  const service: RuntimeProviders = {
    list: () => deps.store.providers.list(),

    save(req: SaveProviderRequest) {
      const info = kindInfo(req.kind)
      const existing = req.id ? deps.store.providers.get(req.id) : undefined
      const newKey = req.apiKey === undefined ? undefined : req.apiKey.trim()
      if (newKey && !info.acceptsApiKey) {
        throw new Error('Claude Code uses your own Claude Code login. It does not take an API key.')
      }
      const defaultModelId =
        req.defaultModelId.trim() ||
        (req.kind === 'anthropic' ? DEFAULT_ANTHROPIC_MODEL : req.kind === 'claude-code' || req.kind === 'codex' ? DEFAULT_MODEL_ALIAS : '')
      const { apiKey: _plaintext, ...rest } = req
      const base = { ...rest, defaultModelId }

      // Keep metadata and the key availability flag unchanged when encryption or the
      // atomic vault write fails. A failed new-provider save leaves no incomplete row.
      const saved = deps.store.providers.save(
        { ...base, hasApiKey: newKey === undefined ? (existing?.hasApiKey ?? false) : !!newKey },
        newKey === undefined ? undefined : provider => deps.secrets.setProviderKey(provider.id, newKey || null)
      )
      invalidateCatalog(saved.id)
      changed()
      return saved
    },

    delete(id) {
      deps.secrets.setProviderKey(id, null)
      deps.store.providers.delete(id)
      invalidateCatalog(id)
      changed()
    },

    async test(id): Promise<ProviderTestResult> {
      let provider: ProviderConfig
      try {
        provider = getProvider(id)
      } catch (err) {
        return { ok: false, message: (err as Error).message, billing: 'unknown' }
      }
      const billing = billingRoute(provider)
      const revision = catalogRevision.get(provider.id)
      if (provider.kind === 'claude-code') {
        const status = await probes.claudeCode()
        if (status.models.length && revision === catalogRevision.get(provider.id)) {
          cache.set(provider.id, { at: Date.now(), models: claudeCodeModelList(status.models) })
        }
        return { ok: status.ok, message: status.message, billing: status.ok ? status.billing : 'unknown' }
      }
      if (provider.kind === 'codex') {
        invalidateCatalog(provider.id)
        if (provider.hasApiKey && !keyOf(provider)) return { ok: false, message: 'The saved Codex API key is unavailable. Edit this provider to restore it.', billing: 'unknown' }
        if (provider.baseUrl && !provider.hasApiKey) return { ok: false, message: 'This Codex provider uses a custom endpoint. Its account and billing route are unknown.', billing: 'unknown' }
        return probes.codex(provider.hasApiKey)
      }
      if (kindInfo(provider.kind).needsApiKey && !keyOf(provider)) {
        return { ok: false, message: 'Add an API key first.', billing }
      }
      try {
        const models = await fetchModels(provider)
        if (revision === catalogRevision.get(provider.id)) cache.set(provider.id, { at: Date.now(), models })
        const where = billing === 'local' ? 'Runs on your own machine or network.' : billing === 'api-key' ? 'Billed per token to this API key.' : ''
        return { ok: true, message: `Connected. ${models.length} model${models.length === 1 ? '' : 's'} available. ${where}`.trim(), billing }
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err), billing }
      }
    },

    async models(id, options) {
      const provider = getProvider(id)
      return (await cachedModels(provider, options?.background ?? false)).map(strip)
    },

    resolve(route) {
      if (!route.providerId) throw new ProviderError('This bot has no model yet. Pick one in its Profile.')
      const provider = deps.store.providers.get(route.providerId)
      if (!provider) throw new ProviderError("This bot's model provider was removed. Pick another model in its Profile.")
      if (!provider.enabled) throw new ProviderError(`${provider.label} is turned off in Settings → Models.`)
      const info = kindInfo(provider.kind)
      const modelId = resolveModelId(provider, route.modelId)
      if (!modelId) throw new ProviderError(`Choose a model for ${provider.label} (in the bot's Profile or the provider's settings).`)
      if (info.needsApiKey && !keyOf(provider)) throw new ProviderError(`${provider.label} has no API key. Add one in Settings → Models.`)
      return {
        provider, modelId, engine: info.engine,
        ...(route.effort && { effort: route.effort }),
        ...(route.speed && { speed: route.speed })
      }
    },

    adapterFor(provider, beforeRequest) {
      // This transport belongs to one turn only. Do not cache it across bots or chats.
      let withdrawn: Error | undefined
      const transport: typeof fetch | undefined = beforeRequest ? async (input, init) => {
        // Some SDKs retry transport errors. A later grant needs a fresh turn.
        if (withdrawn) throw withdrawn
        try { beforeRequest() }
        catch (error) {
          withdrawn = error instanceof Error ? error : new ProviderError('Access changed. Review this request.')
          throw withdrawn
        }
        return fetchImpl(input, init)
      } : undefined
      switch (provider.kind) {
        case 'anthropic':
          return createAnthropicAdapter({ client: anthropicClientFor(provider, transport), capabilities: capabilitiesFor(provider.id) })
        case 'openai':
        case 'google':
        case 'xai':
        case 'openai-compatible': {
          const kind = provider.kind
          const apiKey = kind === 'openai-compatible' ? keyOf(provider) : requireKey(provider)
          return createAiSdkAdapter({ kind, languageModel: makeLanguageModel({ kind, apiKey, baseUrl: modelsUrlBase(provider),
            ...(transport && { fetch: transport }) }) })
        }
        default:
          throw new ProviderError(`${provider.label} runs its own agent; it has no native model adapter.`)
      }
    },

    async modelInfo(providerId, modelId) {
      const provider = deps.store.providers.get(providerId)
      if (!provider || provider.kind === 'claude-code' || provider.kind === 'codex') return undefined
      try {
        return (await cachedModels(provider, true)).find((m) => m.id === modelId)
      } catch (err) {
        console.warn(`[providers] could not list models of ${provider.label}:`, err instanceof Error ? err.message : String(err))
        // Older metadata is still useful for context sizing. It cannot validate a new preference.
        return cache.get(providerId)?.models.find(model => model.id === modelId)
      }
    },

    apiKey(providerId) {
      const provider = deps.store.providers.get(providerId)
      return provider ? keyOf(provider) : undefined
    }
  }
  return service
}
