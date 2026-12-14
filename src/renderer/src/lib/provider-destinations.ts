import type { ProviderConfig } from '@shared/domain'
import { baseUrlOf } from '@shared/provider-catalog'
import { distinctNames } from './distinct-names'

/** Show a comparable destination without exposing credentials, private paths or queries. */
export function providerOrigin(provider: ProviderConfig) {
  try {
    const url = new URL(baseUrlOf(provider) ?? '')
    return ['http:', 'https:'].includes(url.protocol) ? url.origin : undefined
  } catch { return undefined }
}

export function providerDestinations(providers: readonly ProviderConfig[]) {
  const names = distinctNames(providers, p => p.label + ' · ' + (providerOrigin(p) ?? 'Check address'))
  return new Map(providers.map(p => {
    const name = names.get(p.id)!
    // The settings row already shows the label. Keep the same origin and duplicate reference.
    return [p.id, { name, address: name.slice(p.label.length + ' · '.length) }]
  }))
}
