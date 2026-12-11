import type { ModelInfo, ModelRoute, ProviderConfig } from '@shared/domain'
import { resolveModelId } from '@shared/provider-catalog'

const effortOrder = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export function codexSpeedConfig(speed: ModelRoute['speed']): string[] {
  return speed ? ['service_tier=' + JSON.stringify(speed === 'fast' ? 'priority' : speed)] : []
}

export function modelEfforts(values: unknown): Pick<ModelInfo, 'effortLevels'> {
  if (!Array.isArray(values)) return {}
  const effortLevels = effortOrder.filter(value => values.includes(value))
  return effortLevels.length ? { effortLevels } : {}
}

export function codexModelPreferences(efforts: unknown, tiers: unknown): Pick<ModelInfo, 'effortLevels' | 'speedTiers'> {
  const ids = Array.isArray(tiers) ? tiers.map(tier => tier?.id) : []
  const speedTiers: NonNullable<ModelInfo['speedTiers']> = []
  if (ids.includes('priority') || ids.includes('fast')) speedTiers.push('fast')
  if (ids.includes('ultrafast')) speedTiers.push('ultrafast')
  return { ...modelEfforts(efforts), ...(speedTiers.length > 0 && { speedTiers }) }
}

/** Keep optional controls tied to this connection and model, including after a restart. */
export async function checkModelPreferences(
  route: ModelRoute,
  provider: ProviderConfig | undefined,
  models: (providerId: string) => Promise<ModelInfo[]>
) {
  if (route.effort === undefined && route.speed === undefined) return
  if (!provider || !provider.enabled) throw new Error('Choose an enabled provider for these model settings.')
  const modelId = resolveModelId(provider, route.modelId)
  const model = (await models(provider.id)).find(row => row.id === modelId)
  if (route.effort !== undefined && !model?.effortLevels?.includes(route.effort)) {
    throw new Error('This model does not advertise that reasoning effort. Choose an available effort or Provider default.')
  }
  if (route.speed !== undefined && !model?.speedTiers?.includes(route.speed)) {
    throw new Error('This model does not advertise that speed. Choose an available speed or Provider default.')
  }
}

/** The main process stamps only preferences it validated; a provider/model-only change clears both controls. */
export async function selectedModelRoute(
  route: ModelRoute,
  provider: ProviderConfig | undefined,
  models: (providerId: string) => Promise<ModelInfo[]>
): Promise<ModelRoute> {
  const { providerId, modelId, effort, speed } = route
  if (effort === undefined && speed === undefined) return { providerId, modelId }
  await checkModelPreferences(route, provider, models)
  return { providerId, modelId, ...(effort && { effort }), ...(speed && { speed }), preferencesVersion: 1 }
}
