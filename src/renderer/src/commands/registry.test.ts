import { afterEach, describe, expect, it, vi } from 'vitest'
import { Play } from 'lucide-react'
import type { Bot, Project } from '@shared/domain'
import type { Workflow } from '@shared/workflows'
import { chartStyles, documentFormats, visualModes } from '../lib/output-options'
import { useUi } from '../store/ui'
import { seedMockData } from '../lib/mock-seed'
import { filterWithin } from '../components/composer/ActionMenu'
import { workspaceLinks } from '../components/workspace/navigation'
import { composerCommands, type ComposerCommands } from './composer'
import { commandIndex, matchingCommands } from './registry'

const initial = useUi.getState()
afterEach(() => { useUi.setState(initial) })

function workspace(): ComposerCommands {
  const lead = { id: 'l', name: 'fai' } as Bot
  return { bots: new Map([[lead.id, lead]]), lead,
    full: false, attach: vi.fn(), capture: vi.fn(), visual: vi.fn(), insert: vi.fn(), onShare: vi.fn(),
    projects: [], workflows: { state: 'ready', items: [] }, refresh: vi.fn(),
    providers: [], settings: null, connections: [], plugins: { state: 'ready', items: [] }, refreshPlugins: vi.fn() }
}

function workflow(name: string, revision: number): Workflow {
  return { id: crypto.randomUUID(), name, steps: [{ id: 'check', kind: 'review', name: 'Approve' }], revision, updatedAt: 5 }
}

describe('application command registration', () => {
  it('keeps creating a file separate from sharing chat messages, including without a chat', () => {
    const ctx = workspace()
    const commands = composerCommands(ctx)
    expect(matchingCommands(commands, 'file')[0]?.id).toBe('file')
    expect(matchingCommands(commands, 'عرض تقديمي', 'file')[0]?.id).toBe('file:pptx')
    expect(matchingCommands(commands, 'لوحة التحكم')[0]?.id).toBe('dashboard')
    expect(useUi.getState().newFile).toBeUndefined()
    for (const [format, name] of documentFormats) {
      const action = matchingCommands(composerCommands({ ...ctx, onShare: undefined }), name, 'file')[0]
      expect(action?.unavailable).toBeUndefined()
      action?.run?.()
      expect(useUi.getState().newFile).toBe(format)
      useUi.setState({ newFile: undefined })
    }
    expect(ctx.onShare).not.toHaveBeenCalled()
    expect(ctx.insert).not.toHaveBeenCalled()
  })

  it('takes contributions without running them, and rejects ambiguous identifiers', () => {
    const run = vi.fn()
    const register = (label: string) => [{ id: 'inspect', title: label, slug: 'inspect', detail: 'Inspect saved output', icon: Play, run }]
    const index = commandIndex('Inspect results', [register])
    expect(matchingCommands(index, 'saved')[0]?.id).toBe('inspect')
    expect(run).not.toHaveBeenCalled()
    matchingCommands(index, 'inspect')[0]?.run?.()
    expect(run).toHaveBeenCalledOnce()
    expect(() => commandIndex('x', [register, register])).toThrow(/duplicate/i)
    expect(() => commandIndex('x', [register, label => [{ ...register(label)[0]!, id: 'second' }]])).toThrow(/shortcut/)
  })

  it('routes current connection and bundle names by identity and retires stale choices', () => {
    const ctx = workspace()
    const [row] = seedMockData(1).mcp
    const first = crypto.randomUUID(), second = crypto.randomUUID()
    const label = 'Inventory ' + first.slice(-6)
    for (const id of [first, second]) {
      ctx.connections.push({ server: { ...row!.server, id, name: label, enabled: false }, status: { state: 'stopped' } })
      ctx.plugins.items.push({ id, name: label, version: '1', active: false, description: 'Sample', resources: [] })
    }
    const get = (group: string) => matchingCommands(composerCommands(ctx), label, group)
    const connections = get('apps')
    expect(connections).toHaveLength(2)
    expect(connections[0]?.badge).not.toEqual(connections[1]?.badge)
    connections[1]!.run?.()
    expect(useUi.getState().route).toEqual({ kind: 'marketplace', serverId: second })
    const plugins = get('bundles')
    expect(plugins).toHaveLength(2)
    expect(plugins[0]?.detail).toContain(first)
    plugins[0]!.run?.()
    expect(useUi.getState().route).toEqual({ kind: 'marketplace', pluginId: first })
    ctx.plugins.items.shift()
    ctx.connections[0]!.server.name = 'Changed'
    expect(get('apps').map(item => item.id)).toEqual(['connection:' + second])
    expect(get('bundles').map(item => item.id)).toEqual(['bundle:' + second])
    expect(ctx.insert).not.toHaveBeenCalled()
  })

  it('uses workspace destinations and live stable identifiers even with duplicate labels and a command-like name', () => {
    const ctx = workspace()
    const one = workflow('Review 4', 9), two = workflow(one.name, 7)
    const other = workflow('Other 4', 1)
    ctx.workflows.items.push(one, two, other, workflow('/new', 2))
    ctx.projects = [{ id: crypto.randomUUID(), name: 'Review 4', description: 'Workspace' } as Project]
    const index = composerCommands(ctx)
    for (const page of workspaceLinks) expect(index.some(item => item.id === page.kind)).toBe(true)
    const options = matchingCommands(index, 'Review 4', 'workflows')
    expect(options).toHaveLength(2)
    expect(options[0]?.badge).not.toEqual(options[1]?.badge)
    options[1]?.run?.()
    expect(useUi.getState().route).toEqual({ kind: 'workflows', workflowId: two.id, reviewRevision: 7 })
    expect(matchingCommands(index, 'new')[0]?.id).toBe('a:new-chat')
    matchingCommands(index, 'review 4', 'project')[0]?.run?.()
    expect(useUi.getState().route).toEqual({ kind: 'project', id: ctx.projects[0]!.id })
    ctx.workflows.items.splice(0, 2)
    expect(matchingCommands(composerCommands(ctx), '', 'workflows').some(item => item.id.includes(one.id))).toBe(false)
    expect(ctx.insert).not.toHaveBeenCalled()
  })

  it('uses exactly the supported visual and document formats and opens a review, never an automatic save', () => {
    const ctx = workspace()
    const index = composerCommands(ctx)
    for (const format of documentFormats) {
      matchingCommands(index, format[0], 'export')[0]?.run?.()
      expect(ctx.onShare).toHaveBeenLastCalledWith(format[0])
    }
    expect(ctx.onShare).toHaveBeenCalledTimes(documentFormats.length)
    for (const { value, label } of chartStyles) {
      matchingCommands(index, label, 'chart')[0]?.run?.()
      expect(ctx.visual).toHaveBeenLastCalledWith({ mode: 'chart', style: value })
    }
    for (const [mode, label] of visualModes) if (mode !== 'chart') {
      matchingCommands(index, label, 'diagram')[0]?.run?.()
      expect(ctx.visual).toHaveBeenLastCalledWith({ mode })
    }
  })

  it('respects current context and keeps Arabic requests editable', () => {
    const ctx = workspace()
    ctx.full = true
    ctx.onShare = undefined
    const index = composerCommands(ctx)
    expect(matchingCommands(index, 'إرفاق')[0]?.unavailable).toMatch(/file/i)
    expect(matchingCommands(index, 'pdf')[0]?.unavailable).toMatch(/conversation/i)
    expect(matchingCommands(index, 'تفويض')[0]?.id).toBe('delegate')
    matchingCommands(index, 'العربية', 'translate')[0]?.run?.()
    expect(ctx.insert).toHaveBeenCalledWith(expect.stringContaining('ترجم'))
    expect(ctx.attach).not.toHaveBeenCalled()
  })

  it('allows multiword search inside an explicitly opened submenu and never consumes other text', () => {
    const menu = { kind: '/' as const, start: 5, end: 15, prefix: '/workflow ', folder: 'workflows', query: '' }
    const text = 'fai, /workflow فريق البحث'
    expect(filterWithin(menu, text, text.length)?.query).toBe('فريق البحث')
    for (const value of [text + '/path', text + '\nnext', text + ' @role', text.replace('workflow', 'work')])
      expect(filterWithin(menu, value, value.length)).toBeUndefined()
  })
})
