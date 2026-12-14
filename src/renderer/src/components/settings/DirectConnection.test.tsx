import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIRECT_APPS, directConfig } from '@shared/direct-apps'
import type { McpServerConfig } from '@shared/domain'
import type { McpRow } from '../../store/data'
import { installTestDom } from '../chat/test-dom'
import { DirectConnection } from './DirectConnection'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), refreshMcp: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: String }))
vi.mock('../../store/actions', () => ({ refreshMcp: mocks.refreshMcp }))

const authorization = 'Bearer ${GITHUB_MCP_TOKEN}'
const github = DIRECT_APPS.find(app => app.id === 'github')!
let host: HTMLDivElement
let root: Root

beforeEach(async () => {
  const dom = installTestDom()
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const element = create(tag)
    if (tag === 'select') Object.defineProperty(element, 'options', { get: () => element.querySelectorAll('option') })
    if (tag === 'option') Object.defineProperty(element, 'value', { get: () => element.getAttribute('value') })
    return element
  })
  mocks.refreshMcp.mockReset().mockResolvedValue(undefined)
  mocks.invoke.mockReset().mockImplementation(async (channel: string, payload: Partial<McpServerConfig>) => {
    if (channel === 'mcp:save') return { id: 'saved-connection', createdAt: 1, updatedAt: 2, ...payload }
    if (channel === 'mcp:restart') return
    if (channel === 'mcp:auth-status') return { state: 'not-connected', canSignIn: false }
    throw new Error('Unexpected connector request: ' + channel)
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.parentNode?.removeChild(host)
  vi.restoreAllMocks()
})

async function render(app = github, row?: McpRow) {
  await act(async () => root.render(<DirectConnection app={app} row={row} manage={vi.fn()} />))
}

async function click(name: string) {
  const button = [...host.querySelectorAll('button')].find(element => element.textContent === name)
  expect(button, name).toBeDefined()
  await act(async () => { button!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

function existing(headers: Record<string, string>, enabled: boolean): McpRow {
  return {
    server: {
      ...directConfig(github), id: 'saved-connection', name: 'Team repositories', createdAt: 1, updatedAt: 2,
      enabled, headers, disabledTools: ['create_issue'], customInstructions: 'Ask the release owner first.'
    },
    status: { state: 'error', message: 'Example offline connection' }
  }
}

describe('direct connection access', () => {
  it.each(['read-only', 'token'])('saves the requested %s GitHub headers only after Connect', async mode => {
    await render()
    const select = host.querySelector('select')!
    expect(select).not.toBeNull()
    const label = [...host.querySelectorAll('label')].find(element => element.textContent === 'GitHub access')
    expect(select.id).toBeTruthy()
    expect(label?.getAttribute('for')).toBe(select.id)
    expect([...select.options].find(option => option.selected)?.value).toBe('read-only')
    expect([...select.options].find(option => option.value === 'token')?.textContent).toBe('Use token permissions')
    if (mode === 'token') {
      await act(async () => {
        select.value = 'token'
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
    }
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(mocks.refreshMcp).not.toHaveBeenCalled()
    await click('Connect and check tools')
    const writes = mocks.invoke.mock.calls.filter(([channel]) => channel === 'mcp:save')
    expect(writes.length).toBeGreaterThan(0)
    const headers = mode === 'read-only'
      ? { Authorization: authorization, 'X-MCP-Readonly': 'true' }
      : { Authorization: authorization }
    for (const [, payload] of writes) expect(payload.headers).toEqual(headers)
    expect(mocks.invoke).toHaveBeenCalledWith('mcp:restart', { id: 'saved-connection' })
  })

  it.each([
    { name: 'read-only', readOnly: 'true', access: 'GitHub access · Read only' },
    { name: 'literal read-only', readOnly: 'workspace-policy', access: 'GitHub access · Read only' },
    { name: 'provider-determined', access: 'GitHub access · Set by GitHub' },
    { name: 'custom', readOnly: '${TEAM_MODE}', access: 'GitHub access · Custom configuration' }
  ])('displays saved $name access and preserves settings when enabling on retry', async ({ readOnly, access }) => {
    const headers: Record<string, string> = { Authorization: authorization, 'X-Team': 'delivery' }
    if (readOnly) headers['x-mcp-readonly'] = readOnly
    const row = existing(headers, false)
    await render(github, row)
    expect(host.querySelector('select')).toBeNull()
    expect(host.textContent).toContain(access)
    expect(host.textContent).not.toContain('GITHUB_MCP_TOKEN')
    expect(mocks.invoke).not.toHaveBeenCalled()
    await click('Retry connection')
    expect(mocks.invoke.mock.calls).toEqual([
      ['mcp:save', { ...row.server, enabled: true }],
      ['mcp:restart', { id: row.server.id }]
    ])
  })

  it.each(['none', 'oauth'] as const)('describes an imported %s connection without headers or a known token', async authMode => {
    const row = existing({}, true)
    delete row.server.headers
    row.server.authMode = authMode
    await render(github, row)
    expect(host.querySelector('select')).toBeNull()
    expect(host.textContent).toContain('GitHub access · Set by GitHub')
    expect(host.textContent).not.toMatch(/token permissions|GITHUB_MCP_TOKEN|personal access token/i)
    expect(host.textContent).toMatch(/repositor(?:y|ies).*credentials/i)
    const expectedReads = authMode === 'oauth' ? [['mcp:auth-status', { id: row.server.id }]] : []
    expect(mocks.invoke.mock.calls).toEqual(expectedReads)
  })

  it('restarts an already-enabled existing server without rewriting its saved configuration', async () => {
    const row = existing({ Authorization: authorization, 'X-Team': 'delivery' }, true)
    await render(github, row)
    await click('Retry connection')
    expect(mocks.invoke.mock.calls).toEqual([['mcp:restart', { id: row.server.id }]])
  })

  it.each(['google-drive', 'google-docs', 'stripe', 'notion', 'microsoft-learn'])('omits GitHub access for %s', async id => {
    await render(DIRECT_APPS.find(app => app.id === id)!)
    expect(host.querySelector('select')).toBeNull()
    expect(host.textContent).not.toContain('GitHub access')
    expect(mocks.invoke).not.toHaveBeenCalled()
  })
})
