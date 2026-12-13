import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot, Id, Skill } from '@shared/domain'
import { installTestDom } from '../chat/test-dom'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: (error: Error) => error.message }))
vi.mock('../../store/ui', () => ({ confirmDialog: vi.fn(), toast: vi.fn() }))
vi.mock('../../store/actions', () => ({ reportError: vi.fn(), run: vi.fn(), updateBot: vi.fn() }))
import { SkillsTab } from './SkillsTab'

const bot: Bot = {
  id: 'bot', name: 'Recorder', handle: 'recorder', label: '', description: '', soul: '',
  avatar: { shape: 'egg', color: 'blue' }, model: { providerId: 'local', modelId: 'model' },
  isPrimary: false, toolPermissions: {}, mcpServerIds: [], skillIds: [], notify: false,
  dailyRunLimit: 0, pinned: false, hidden: false, createdAt: 0, updatedAt: 0
}

function skill(partial: Pick<Skill, 'id' | 'name' | 'source' | 'dir' | 'description'> & Partial<Skill>): Skill {
  return { readOnly: partial.source === 'external', updatedAt: 1, ...partial }
}

let skills: Skill[]
let assigned: Id[]
let root: Root
let host: HTMLDivElement

beforeEach(async () => {
  installTestDom()
  mocks.invoke.mockReset()
  skills = []
  assigned = []
  mocks.invoke.mockImplementation(async (channel: string, input: { botId?: Id } = {}) => {
    if (channel !== 'skills:list') throw new Error(`Unexpected channel ${channel}`)
    const listed = input.botId
      ? skills.filter((item) => assigned.includes(item.id) || item.ownerBotId === input.botId)
      : skills
    return structuredClone(listed)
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

async function render() {
  await act(async () => root.render(<SkillsTab bot={{ ...bot, skillIds: assigned }} />))
}

function row(description: string): string {
  const found = [...host.querySelectorAll('li')].find((item) => item.textContent?.includes(description))
  expect(found, `row ${description}`).toBeDefined()
  return found?.textContent ?? ''
}

describe('skill source labels', () => {
  it('shows distinct home-relative sources when external skills share a name', async () => {
    skills = [
      skill({
        id: 'codex', name: 'agent-run-report', source: 'external', description: 'Codex copy',
        dir: 'C:\\Users\\sample\\.codex\\skills\\agent-run-report'
      }),
      skill({
        id: 'agents', name: 'agent-run-report', source: 'external', description: 'Agents copy',
        dir: '/home/sample/.agents/skills/agent-run-report'
      })
    ]
    await render()
    const codex = row('Codex copy')
    const agents = row('Agents copy')
    expect(codex).toContain('agent-run-report')
    expect(agents).toContain('agent-run-report')
    expect(codex).toContain('~/.codex')
    expect(agents).toContain('~/.agents')
    expect(codex).not.toContain('~/.agents')
    expect(agents).not.toContain('~/.codex')
    for (const text of [codex, agents]) {
      expect(text).toContain('Read-only')
      expect(text).not.toContain('sample')
      expect(text).not.toContain('~/.codex/skills')
      expect(text).not.toContain('~/.agents/skills')
      expect(text).not.toMatch(/[A-Za-z]:\\/)
      expect(text).not.toContain('/home/')
    }
    expect([...host.querySelectorAll('li')]).toHaveLength(2)
    expect(mocks.invoke.mock.calls.every(([channel]) => channel === 'skills:list')).toBe(true)
  })

  it('shows no extra source label when a skill name is unique', async () => {
    skills = [
      skill({
        id: 'solo', name: 'only-skill', source: 'external', description: 'Unique copy',
        dir: 'C:\\Users\\sample\\.claude\\skills\\only-skill'
      })
    ]
    await render()
    const unique = row('Unique copy')
    expect(unique).toContain('only-skill')
    expect(unique).toContain('Read-only')
    expect(unique).not.toContain('~/.claude')
    expect(unique).not.toContain('Library')
    expect(unique).not.toContain('Private')
    expect(unique).not.toContain('sample')
  })

  it('labels duplicate names in the skills a bot can use', async () => {
    skills = [
      skill({
        id: 'codex', name: 'agent-run-report', source: 'external', description: 'Codex copy',
        dir: 'C:\\Users\\sample\\.codex\\skills\\agent-run-report'
      }),
      skill({
        id: 'agents', name: 'agent-run-report', source: 'external', description: 'Agents copy',
        dir: 'C:\\Users\\sample\\.agents\\skills\\agent-run-report'
      }),
      skill({
        id: 'solo', name: 'only-skill', source: 'external', description: 'Unique copy',
        dir: 'C:\\Users\\sample\\.claude\\skills\\only-skill'
      })
    ]
    assigned = ['codex', 'agents', 'solo']
    await render()
    expect(host.textContent).not.toContain('Add from your library')
    expect(row('Codex copy')).toContain('~/.codex')
    expect(row('Agents copy')).toContain('~/.agents')
    const unique = row('Unique copy')
    expect(unique).toContain('Read-only')
    expect(unique).not.toContain('~/.claude')
    expect([...host.querySelectorAll('li')]).toHaveLength(3)
  })

  it('labels a library skill and a private skill that share a name', async () => {
    skills = [
      skill({
        id: 'owned', name: 'notes', source: 'bot', description: 'Owned notes', ownerBotId: bot.id,
        dir: 'C:\\Users\\sample\\AppData\\Roaming\\faibots\\bot-skills\\bot\\notes'
      }),
      skill({
        id: 'shared', name: 'notes', source: 'library', description: 'Shared notes',
        dir: 'C:\\Users\\sample\\AppData\\Roaming\\faibots\\skills\\notes'
      }),
      skill({
        id: 'solo-lib', name: 'weekly-report', source: 'library', description: 'Weekly notes',
        dir: 'C:\\Users\\sample\\AppData\\Roaming\\faibots\\skills\\weekly-report'
      })
    ]
    await render()
    const owned = row('Owned notes')
    const shared = row('Shared notes')
    const weekly = row('Weekly notes')
    expect(owned).toContain('Private')
    expect(owned).not.toContain('Library')
    expect(shared).toContain('Library')
    expect(shared).not.toContain('Private')
    expect(weekly).not.toContain('Library')
    expect(weekly).not.toContain('Private')
    for (const text of [owned, shared, weekly]) {
      expect(text).not.toContain('sample')
      expect(text).not.toContain('AppData')
    }
    expect([...host.querySelectorAll('li')]).toHaveLength(3)
  })
})
