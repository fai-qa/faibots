import type { ProviderConfig } from '@shared/domain'
import type { ProviderTestResult } from '@shared/ipc'
import { useData } from '../store/data'
import { errorMessage, invoke } from './bridge'

const pending = new Map<string, symbol>()

export function providerStatus(provider: ProviderConfig, test?: ProviderTestResult) {
  if (!provider.enabled) return 'Disabled'
  if (!test) return 'Not checked'
  if (!test.ok) return test.codexLoginCommand ? 'Sign-in required' : 'Check failed'
  if (provider.kind === 'codex' && provider.hasApiKey) return 'Key configured'
  if (provider.kind === 'codex' || provider.kind === 'claude-code') return 'Signed in'
  return 'Connected'
}

export function invalidateProviderCheck(id: string) {
  pending.delete(id)
  useData.setState((s) => {
    if (!(id in s.providerTests)) return s
    const providerTests = { ...s.providerTests }
    delete providerTests[id]
    return { providerTests }
  })
}

export async function checkProvider(provider: ProviderConfig) {
  if (!provider.enabled) return
  const request = Symbol()
  pending.set(provider.id, request)
  let result: ProviderTestResult
  try {
    result = await invoke('providers:test', { id: provider.id })
  } catch (error) {
    result = { ok: false, billing: 'unknown', message: errorMessage(error) }
  }
  if (pending.get(provider.id) !== request) return
  pending.delete(provider.id)
  useData.setState((s) => {
    const current = s.providers.find((p) => p.id === provider.id)
    if (!current?.enabled || current.updatedAt !== provider.updatedAt) return s
    return { providerTests: { ...s.providerTests, [provider.id]: result } }
  })
}
