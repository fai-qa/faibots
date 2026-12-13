import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderConfig } from '@shared/domain'
import type { ProviderTestResult } from '@shared/ipc'
import { invoke } from './bridge'
import { checkProvider, invalidateProviderCheck, providerStatus } from './provider-checks'
import { useData } from '../store/data'

vi.mock('./bridge', () => ({ invoke: vi.fn(), errorMessage: (error: Error) => error.message }))
const local: ProviderConfig = { id: 'local', label: 'Local', kind: 'openai-compatible', defaultModelId: 'demo',
  enabled: true, hasApiKey: false, updatedAt: 10, createdAt: 10 }
const success: ProviderTestResult = { ok: true, message: 'Connected', billing: 'local' }

beforeEach(() => {
  vi.mocked(invoke).mockReset()
  useData.setState({ providers: [local], providerTests: {} })
})

describe('provider connection evidence', () => {
  it('keeps configuration, last check, sign-in and disabled states distinct', () => {
    expect(providerStatus(local)).toBe('Not checked')
    expect(providerStatus(local, success)).toBe('Connected')
    expect(providerStatus({ ...local, enabled: false }, success)).toBe('Disabled')
    expect(providerStatus({ ...local, kind: 'codex', hasApiKey: true }, success)).toBe('Key configured')
    expect(providerStatus({ ...local, kind: 'codex' }, { ...success, ok: false, codexLoginCommand: 'codex login' })).toBe('Sign-in required')
  })

  it('drops results from an in-flight check when a saved key or endpoint changes', async () => {
    let finish!: (value: ProviderTestResult) => void
    vi.mocked(invoke).mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
    const checking = checkProvider(local)
    invalidateProviderCheck(local.id)
    finish(success)
    await checking
    expect(useData.getState().providerTests).toEqual({})
  })

  it('discards results for an externally changed configuration and replaces an old success on connection loss', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(success)
    const checking = checkProvider(local)
    useData.setState({ providers: [{ ...local, updatedAt: 11 }] })
    await checking
    expect(useData.getState().providerTests).toEqual({})
    useData.setState({ providers: [local], providerTests: { local: success } })
    vi.mocked(invoke).mockRejectedValueOnce(new Error('Fixture offline'))
    await checkProvider(local)
    expect(useData.getState().providerTests.local).toEqual({ ok: false, billing: 'unknown', message: 'Fixture offline' })
  })
})
