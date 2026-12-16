/// <reference types="node" />
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot, Conversation, Entry } from '@shared/domain'

const resolveApproval = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../../store/actions', () => ({ resolveApproval }))

import { APPROVAL_EMPTY_COMMAND, ApprovalCard } from './ApprovalCard'
import { overviewGraph, overviewLines, WhoSaidWhatView } from './WhoSaidWhat'

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../..')
const AMBER = /#(?:f28a2e|b25e00|f2a15c|ffb35c|e6c24d|8f6c00|fbf5e2|5fc88a|ffb35c)|#fb6a00|#ff9c00|aui-amber|aui-orange|aui-warning|aui-green/i

function bot(partial: Partial<Bot> & Pick<Bot, 'id' | 'name'>): Bot {
  return {
    handle: partial.name.toLowerCase(),
    label: 'Research',
    description: '',
    soul: '',
    avatar: { shape: 'egg', color: 'violet' },
    model: { providerId: 'p', modelId: 'claude-opus-5-5' },
    isPrimary: false,
    toolPermissions: {},
    mcpServerIds: 'all',
    skillIds: [],
    notify: true,
    dailyRunLimit: 0,
    pinned: false,
    hidden: false,
    createdAt: 0,
    updatedAt: 0,
    ...partial
  }
}

function approvalEntry(input: unknown, summary = 'Run the test suite before we ship.'): Entry {
  return {
    id: 'e-ap',
    conversationId: 'c1',
    seq: 1,
    kind: 'approval',
    author: { kind: 'bot', botId: 'b-fai' },
    text: summary,
    mentions: [],
    mentionsEveryone: false,
    attachments: [],
    isStreaming: false,
    createdAt: 1,
    updatedAt: 1,
    approval: {
      approvalId: 'ap-1',
      toolName: 'shell',
      summary,
      input,
      status: 'pending'
    }
  }
}

const fai = bot({ id: 'b-fai', name: 'fai', label: 'Chief of staff', isPrimary: true, avatar: { shape: 'squircle', color: 'blue' } })
const iris = bot({ id: 'b-iris', name: 'Iris', label: 'Research' })
const juno = bot({ id: 'b-juno', name: 'Juno', label: 'Writing, marketing', avatar: { shape: 'cloud', color: 'orange' } })
const bots = new Map([[fai.id, fai], [iris.id, iris], [juno.id, juno]])
const conv: Conversation = {
  id: 'g1',
  kind: 'group',
  botIds: [fai.id, iris.id, juno.id],
  title: 'Launch crew',
  notes: '',
  lastEntryAt: 0,
  unreadCount: 0,
  createdAt: 0,
  updatedAt: 0
}

function message(id: string, author: Entry['author'], text: string): Entry {
  return {
    id,
    conversationId: conv.id,
    seq: 1,
    kind: 'message',
    author,
    text,
    mentions: [],
    mentionsEveryone: false,
    attachments: [],
    isStreaming: false,
    createdAt: 10,
    updatedAt: 10
  }
}

const entries: Entry[] = [
  message('m-you', { kind: 'user' }, "Quick sync: what's left before Thursday?"),
  message('m-fai', { kind: 'bot', botId: fai.id }, 'From my side the checklist is 7 of 10 done.'),
  {
    ...message('m-pass', { kind: 'bot', botId: juno.id }, 'Juno passed'),
    kind: 'event'
  }
]

describe('approval card', () => {
  beforeEach(() => resolveApproval.mockClear())

  it('shows only Allow once and Deny, and the real command', () => {
    const html = renderToStaticMarkup(<ApprovalCard entry={approvalEntry({ command: 'npm test', cwd: 'C:\\work' })} conversationBotIds={['b-fai']} />)
    expect(html).toContain('Allow once')
    expect(html).toContain('Deny')
    expect(html).toContain('npm test')
    expect(html).not.toContain('Running a command')
    expect(html).not.toContain('type="checkbox"')
    expect(html).not.toContain('Never allow')
    expect(html).not.toContain('>shell<')
    expect(html).not.toContain('exact command shown here')
  })

  it.each(['allow_once', 'always'] as const)('stops asking about a granted action in chat and the overview (%s)', (decision) => {
    const request = approvalEntry({ command: 'npm test' })
    expect(overviewLines([request], bots, 'Team')[0]?.text).toMatch(/^Allow /)
    request.approval = { ...request.approval!, status: 'resolved', decision }
    expect(overviewLines([request], bots, 'Team')).toEqual([])
    expect(renderToStaticMarkup(<ApprovalCard entry={request} conversationBotIds={['b-fai']} />)).toBe('')
  })

  it.each([
    ['resolved', 'deny', 'Denied'],
    ['resolved', 'never', 'Never allowed'],
    ['expired', undefined, 'Approval expired']
  ] as const)('shows the outcome of a %s request (%s) without asking again', (status, decision, label) => {
    const request = approvalEntry({ command: 'npm test' })
    request.approval = { ...request.approval!, status, decision }
    const html = renderToStaticMarkup(<ApprovalCard entry={request} conversationBotIds={['b-fai']} />)
    expect(html).toContain(label)
    expect(html).not.toContain('Allow once')
    expect(overviewLines([request], bots, 'Team')[0]?.text).toContain(label)
    expect(overviewLines([request], bots, 'Team')[0]?.text).not.toMatch(/^Allow /)
  })

  it('says when the request has no command', () => {
    const html = renderToStaticMarkup(<ApprovalCard entry={approvalEntry({})} conversationBotIds={['b-fai']} />)
    expect(html).toContain(APPROVAL_EMPTY_COMMAND)
    expect(html).not.toContain('npm test')
    expect(html).not.toContain('exact command shown here')
  })

  it('shows the browser connection and proposed action without a shell placeholder or internal ID', () => {
    const entry = approvalEntry({ element: 'Apply filter' }, 'Click “Apply filter”')
    entry.approval!.toolName = 'mcp__browser_click__0123456789abcdef0123456789abcdef'
    entry.approval!.toolLabel = 'Using Browser'
    const html = renderToStaticMarkup(<ApprovalCard entry={entry} conversationBotIds={['b-fai']} />)
    expect(html).toContain('Using Browser')
    expect(html).toContain('Apply filter')
    expect(html).toContain('Allow once')
    expect(html).not.toContain('browser_click')
    expect(html).not.toContain(APPROVAL_EMPTY_COMMAND)
  })

  it('shows the approval description as words, without markdown backticks', () => {
    const html = renderToStaticMarkup(
      <ApprovalCard entry={approvalEntry({ command: 'npm test', cwd: 'C:\\work' }, 'Run `npm test` in `C:\\work`')} conversationBotIds={['b-fai']} />
    )
    expect(html).toContain('Run npm test in C:\\work')
    expect(html).toContain('npm test')
    expect(html).not.toContain('`')
  })

  it('calls the existing allow and deny handlers', async () => {
    const { installTestDom } = await import('./test-dom')
    installTestDom()
    const { createRoot } = await import('react-dom/client')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const view = createRoot(host)
    await act(async () => {
      view.render(<ApprovalCard entry={approvalEntry({ command: 'npm test' })} conversationBotIds={['b-fai']} />)
    })
    const buttons = [...host.querySelectorAll('button')]
    const allow = buttons.find((button) => button.textContent?.includes('Allow once'))
    const deny = buttons.find((button) => button.textContent?.includes('Deny'))
    expect(allow).toBeTruthy()
    expect(deny).toBeTruthy()
    await act(async () => {
      allow?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(resolveApproval).toHaveBeenCalledWith('ap-1', 'allow_once')
    // A failed save can return from the action without an updated entry.
    // Only the host's decision may retire the question.
    expect(host.querySelector('.ui-apc__deny')).not.toBeNull()
    expect(host.textContent).toContain('Allow once')
    await act(async () => {
      view.render(<ApprovalCard key="deny" entry={approvalEntry({ command: 'npm test' })} conversationBotIds={['b-fai']} />)
    })
    const denyAgain = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('Deny'))
    await act(async () => {
      denyAgain?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(resolveApproval).toHaveBeenCalledWith('ap-1', 'deny')
    await act(async () => {
      view.unmount()
    })
  })
})

describe('who said what', () => {
  const added = {
    ...message('m-added', { kind: 'system' }, 'Juno was added to the chat'),
    kind: 'event' as const
  }
  const lines = overviewLines([added, ...entries], bots, 'Launch crew')
  const graph = overviewGraph(conv, bots, entries, new Map())

  it('defaults to the list of real lines', () => {
    const html = renderToStaticMarkup(
      <WhoSaidWhatView title="Launch crew" lines={lines} graph={graph} bots={bots} userInitial="A" onMap={() => undefined} onBack={() => undefined} />
    )
    expect(html).toContain('Who said what')
    expect(html).toContain('This conversation, in order.')
    expect(html).toContain('Show as map')
    expect(html).toContain('Quick sync:')
    expect(html).toContain('Thursday?')
    expect(html).toContain('Juno had nothing to add')
    expect(html).not.toContain('ui-aggc')
    expect(html).not.toContain('claude-opus')
    expect(html).not.toContain('send_to_agent')
    expect(html).not.toContain('passed')
    expect(html).toContain('You → Launch crew')
    expect(html).toContain('fai → Launch crew')
    expect(html).toContain('Juno → Launch crew')
    expect(html).toContain('data-overview-line')
    expect(html).toContain('data-overview-avatar')
    expect(html).toContain('max-w-[680px]')
    expect(html).toContain('mx-auto')
    expect(html).toContain('>A<')
    expect(html).not.toContain('faibots')
    expect(html).not.toContain('Juno was added to the chat')
  })

  it('addresses a group send_to_agent to the peer, not the group title', () => {
    const asked = 'What did you find on competitor pricing for the launch?'
    const send: Entry = {
      ...message('m-send', { kind: 'bot', botId: fai.id }, ''),
      kind: 'tool-call',
      toolCall: {
        callId: 'c-group',
        toolName: 'send_to_agent',
        title: 'Messaged Iris',
        input: { to: '@iris', message: asked },
        status: 'done'
      }
    }
    const groupLines = overviewLines([...entries, send], bots, 'Launch crew')
    const handoff = groupLines.find((line) => line.id === 'm-send')
    expect(handoff).toMatchObject({ who: 'fai', target: 'Iris' })
    expect(handoff?.text).toBe(asked)
    expect(groupLines.find((line) => line.who === 'You')?.target).toBe('Launch crew')
    expect(groupLines.some((line) => line.text.includes('Northwind'))).toBe(false)
    const html = renderToStaticMarkup(
      <WhoSaidWhatView title="Launch crew" lines={groupLines} graph={graph} bots={bots} userInitial="A" onMap={() => undefined} onBack={() => undefined} />
    )
    expect(html).toContain('fai → Iris')
    expect(html).toContain('You → Launch crew')
    expect(html).toContain('fai → Launch crew')
  })

  it('fills the map pane instead of a short fixed stage', () => {
    const html = renderToStaticMarkup(
      <WhoSaidWhatView title="Launch crew" lines={lines} graph={graph} map paneHeight={720} onMap={() => undefined} onBack={() => undefined} />
    )
    const height = Number(/data-stage-height="(\d+)"/.exec(html)?.[1] ?? 0)
    expect(height).toBeGreaterThan(600)
    expect(height).not.toBe(440)
    expect(html).toContain('3 bots')
  })

  it('shows the map of the real bots when asked', () => {
    const html = renderToStaticMarkup(
      <WhoSaidWhatView title="Launch crew" lines={lines} graph={graph} map onMap={() => undefined} onBack={() => undefined} />
    )
    expect(html).toContain('Show as list')
    expect(html).toContain('3 bots')
    expect(html).toContain('ui-aggc')
    expect(html).toContain('fai')
    expect(html).toContain('Iris')
    expect(html).toContain('Juno')
    expect(html).not.toContain('Nova')
    expect(graph.nodes.map((node) => node.name).sort()).toEqual(['Iris', 'Juno', 'You', 'fai'])
    expect(graph.calls.map((call) => call.label)).toEqual([
      "Quick sync: what's left before Thursday?",
      'From my side the checklist is 7 of 10 done.'
    ])
  })
})

describe('phase 2 affectUI files', () => {
  const css = readFileSync(resolve(root, 'src/renderer/src/index.css'), 'utf8')

  it('keeps the registry source plus the notice line', () => {
    for (const [file, contentHash] of [
      ['approval-card-clean.tsx', '577061d34c9e36592a8428b753ae3390097d7e5b8d3afd0aa3663596a6641d22'],
      ['agent-graph-clean.tsx', '45f29a28b3f039255efd8fac4d8616774b3b978398dd7804852dc2402142d1f6']
    ] as const) {
      const text = readFileSync(resolve(root, 'src/renderer/src/components/ui', file), 'utf8')
      const body = text.split('\n').slice(1).join('\n')
      expect(text.startsWith("// affectUI Pro – licensed under https://www.affectui.com/license")).toBe(true)
      expect(createHash('sha256').update(body).digest('hex')).toBe(contentHash)
    }
  })

  it('overrides amber and stops motion for the approval card and the graph', () => {
    for (const file of ['approval-card-clean.tsx', 'agent-graph-clean.tsx']) {
      const source = readFileSync(resolve(root, 'src/renderer/src/components/ui', file), 'utf8')
      expect(source).toContain('@media (prefers-reduced-motion: reduce)')
      for (const line of source.split('\n')) {
        if (!AMBER.test(line)) continue
        const assigned = /(--[\w-]+)\s*:/.exec(line)
        if (!assigned?.[1]) continue
        const rule = new RegExp(`${assigned[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*([^;]+);`, 'g')
        const values = [...css.matchAll(rule)].map((match) => match[1] ?? '')
        expect(values.length, `${file} ${assigned[1]}`).toBeGreaterThan(0)
        expect(
          values.some((value) => !AMBER.test(value)),
          `${file} ${assigned[1]} ${values.join(' | ')}`
        ).toBe(true)
      }
    }
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/)
  })
})
