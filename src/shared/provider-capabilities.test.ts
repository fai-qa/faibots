import { describe, expect, it } from 'vitest'
import type { ProviderConfig } from './domain'
import { directModelIssue, isDirectModelProvider } from './provider-capabilities'

const provider: ProviderConfig = { id: 'direct', kind: 'openai-compatible', label: 'Local model', enabled: true,
  hasApiKey: false, defaultModelId: 'fixture', createdAt: 0, updatedAt: 0 }

describe('direct model capability', () => {
  it('allows configured direct routes and custom model overrides without treating subscription agents as direct APIs', () => {
    expect(directModelIssue(provider, '')).toBeUndefined()
    expect(directModelIssue({ ...provider, defaultModelId: '' }, 'custom')).toBeUndefined()
    for (const kind of ['codex', 'claude-code'] as const) {
      const external = { ...provider, kind }
      expect(isDirectModelProvider(external)).toBe(false)
      expect(directModelIssue(external, 'default')).toMatch(/works in chat/)
    }
  })
  it('explains missing, disabled, unconfigured and key-required providers before an action is offered', () => {
    expect(directModelIssue(undefined, '')).toMatch(/Choose/)
    expect(directModelIssue({ ...provider, enabled: false }, '')).toMatch(/turned off/)
    expect(directModelIssue({ ...provider, defaultModelId: '' }, '  ')).toMatch(/Choose a model/)
    expect(directModelIssue({ ...provider, kind: 'openai' }, '')).toMatch(/API key/)
    expect(directModelIssue({ ...provider, kind: 'anthropic', hasApiKey: true, defaultModelId: '' }, '')).toBeUndefined()
  })
})
