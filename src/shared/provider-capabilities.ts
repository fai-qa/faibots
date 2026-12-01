import type { ProviderConfig } from './domain'
import { kindInfo, resolveModelId } from './provider-catalog'

/** Direct completions are tool-free calls; subscription agents use a different execution path. */
export function isDirectModelProvider(provider: ProviderConfig): boolean {
  return kindInfo(provider.kind).engine === 'native'
}

/** UI readiness only. The main process rechecks the live provider and stored credentials. */
export function directModelIssue(provider: ProviderConfig | undefined, modelId: string): string | undefined {
  if (!provider) return 'Choose a configured model provider.'
  if (!provider.enabled) return `${provider.label} is turned off. Choose an enabled provider.`
  if (!isDirectModelProvider(provider)) return `${provider.label} works in chat. This action needs a direct model connection.`
  if (kindInfo(provider.kind).needsApiKey && !provider.hasApiKey) return `${provider.label} needs an API key in Models & providers.`
  if (!resolveModelId(provider, modelId.trim())) return `Choose a model for ${provider.label}.`
  return undefined
}
