/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Bot, Conversation, Entry, ToolCallInfo } from '@shared/domain'
import type { ExchangeMessage, ExchangeSummary } from '@shared/exchange-activity'
import { Composer } from '../composer/Composer'
import { TOOLS_TAB_STANDING_LINE, ToolsTab } from '../details/ToolsTab'
import { useData } from '../../store/data'
import { AuthorRun } from './AuthorRun'
import { dmHeaderRole } from './ChatView'
import { ChatTrail, runningApprovalPairs, trailSteps } from './ChatTrail'
import { eventLineText, EventLine } from './EventLine'
import { RelayRow } from './ExchangeActivity'
import { installTestDom } from './test-dom'
import { ToolCallRow } from './ToolCallRow'
import { Transcript } from './Transcript'
import * as exchangeActivity from './useExchangeActivity'

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../..')
const RAW_TOOL = /update_memory|send_to_agent|pass_turn|mcp__|claude-opus-5-5|gpt-5/
const AMBER = /#(?:f28a2e|b25e00|f2a15c|ffb35c|f49b61|edc18c)|rgba\(\s*242\s*,\s*(?:138|161)\s*,\s*(?:46|92)/i
const PURPLE = /#(?:cfaff5|a651f0)/i

function bot(partial: Partial<Bot> & Pick<Bot, 'id' | 'name'>): Bot {
  return {
    handle: partial.name.toLowerCase(),
    label: 'Chief of staff',
    description: '',
    soul: '',
    avatar: { shape: 'squircle', color: 'blue' },
    model: { providerId: 'p-anthropic', modelId: 'claude-opus-5-5' },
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

function entry(partial: Partial<Entry> & Pick<Entry, 'kind' | 'author'>): Entry {
  return {
    id: 'e1',
    conversationId: 'c1',
    seq: 1,
    text: '',
    mentions: [],
    mentionsEveryone: false,
    attachments: [],
    isStreaming: false,
    createdAt: 1_000,
    updatedAt: 6_000,
    ...partial
  }
}

const fai = bot({ id: 'b-fai', name: 'fai', handle: 'fai', isPrimary: true, avatar: { shape: 'squircle', color: 'blue' } })
const iris = bot({ id: 'b-iris', name: 'Iris', handle: 'iris', label: 'Research', avatar: { shape: 'egg', color: 'violet' } })
const juno = bot({ id: 'b-juno', name: 'Juno', label: 'Writing, marketing', avatar: { shape: 'cloud', color: 'orange' } })

const question = 'What did you find on competitor pricing for the launch? Alex wants a short summary.'
const answer = 'Short version:\n\n- Northwind: $10 per seat.\n\nTwo of three charge per seat.'
const resultText = 'Two of the three charge per seat; one charges per workspace. Median price is $12 per seat per month.'

const call: ToolCallInfo = {
  callId: 'call-x-1',
  toolName: 'send_to_agent',
  title: 'Messaged Iris',
  input: { to: '@iris', message: question },
  status: 'done',
  resultText
}

const summary: ExchangeSummary = {
  anchorId: 'e-call',
  callerId: fai.id,
  botIds: [fai.id, iris.id],
  messageCount: 2,
  active: false
}

const messages: ExchangeMessage[] = [
  {
    id: 'm1',
    conversationId: 'x1',
    authorId: fai.id,
    recipientId: iris.id,
    text: question,
    createdAt: 1,
    isStreaming: false,
    selectionReason: 'Iris researched competitor pricing for this launch.',
    selectionComparison: { kind: 'research', count: 3, medianMs: 1200, metered: 2, medianTokens: 424242 }
  },
  { id: 'm2', conversationId: 'x1', authorId: iris.id, recipientId: fai.id, text: answer, createdAt: 2, isStreaming: false }
]

const bots = new Map([[fai.id, fai], [iris.id, iris], [juno.id, juno]])

function relay(open: boolean) {
  return renderToStaticMarkup(
    <RelayRow row={summary} bots={bots} call={call} messages={messages} defaultOpen={open} />
  )
}

describe('exchange relay', () => {
  it('stays about a message tall and uses only the real summary when collapsed', () => {
    const html = relay(false)
    expect(html).toContain('fai')
    expect(html).toContain('to')
    expect(html).toContain('Iris')
    expect(html).toContain('2 messages with Iris')
    expect(html).toContain('Messaged Iris')
    expect(html).toContain('Two of the three charge per seat; one charges per workspace.')
    expect(html).not.toContain('Short version')
    expect(html).not.toContain(question)
    expect(html).not.toContain('Idle')
    expect(html).not.toContain('Ready for a task')
    expect(html).not.toContain('lost')
    expect(html).not.toMatch(RAW_TOOL)
    expect(html).toContain('aria-label="Open bot conversation: 2 messages with Iris"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('Show')
  })

  it('expands to the real question and answer and nothing else', () => {
    const html = relay(true)
    expect(html).toContain(question)
    expect(html).toContain('Northwind')
    expect(html).toContain('Two of three charge per seat.')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('Hide')
    expect(html).toContain('aria-label="Hide the messages with Iris"')
    const items = html.match(/data-relay-line/g) ?? []
    expect(items).toHaveLength(2)
    expect(html).not.toContain('Idle')
    expect(html).not.toContain('Ready for a task')
    expect(html).not.toContain('Why Iris was chosen')
    expect(html).not.toContain('Why ')
    expect(html).not.toContain('Iris researched competitor pricing for this launch.')
    expect(html).not.toContain('424242')
    expect(html).not.toContain('lost')
    expect(html).not.toMatch(RAW_TOOL)
  })

  it('closes on Escape and returns focus to the toggle', async () => {
    installTestDom()
    const { createRoot } = await import('react-dom/client')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const rootNode = createRoot(host)
    await act(async () => {
      rootNode.render(<RelayRow row={summary} bots={bots} call={call} messages={messages} />)
    })
    const button = host.querySelector('button')
    expect(button).toBeTruthy()
    button?.focus()
    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(button?.getAttribute('aria-expanded')).toBe('true')
    const region = host.querySelector('[role="region"]')
    expect(region?.textContent).toContain(question)
    expect(region?.textContent).toContain('Northwind')
    ;(region as HTMLElement | null)?.focus()
    expect(document.activeElement).toBe(region)
    await act(async () => {
      region?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(button?.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(button)
    expect(host.textContent).not.toContain(question)
    await act(async () => {
      rootNode.unmount()
    })
  })
})

describe('chat copy', () => {
  it('says a bot had nothing to add', async () => {
    useData.setState({ bots: [juno], botMap: new Map([[juno.id, juno]]) })
    const passed = entry({
      kind: 'event',
      author: { kind: 'bot', botId: juno.id },
      text: 'Juno passed'
    })
    expect(eventLineText(passed, 'Juno')).toBe('Juno had nothing to add')
    const tool = entry({
      kind: 'tool-call',
      author: { kind: 'bot', botId: juno.id },
      text: 'Juno passed',
      toolCall: { callId: 'p1', toolName: 'pass_turn', title: 'Passing', input: {}, status: 'done' }
    })
    expect(eventLineText(tool, 'Juno')).toBe('Juno had nothing to add')
    installTestDom()
    const { createRoot } = await import('react-dom/client')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const rootNode = createRoot(host)
    await act(async () => {
      rootNode.render(<EventLine entry={passed} />)
    })
    expect(host.textContent).toContain('Juno had nothing to add')
    expect(host.textContent).not.toContain('passed')
    await act(async () => {
      rootNode.render(<EventLine entry={tool} />)
    })
    expect(host.textContent).toContain('Juno had nothing to add')
    expect(host.textContent).not.toMatch(RAW_TOOL)
    await act(async () => {
      rootNode.unmount()
    })
  })

  it('tells people where Always allow and Never allow live', () => {
    const html = renderToStaticMarkup(<ToolsTab bot={fai} />)
    expect(html).toContain(TOOLS_TAB_STANDING_LINE)
    expect(TOOLS_TAB_STANDING_LINE).toBe('Choose Always allow or Never allow here. It applies to this bot only.')
  })

  it('keeps the Send control as an icon button named Send message', () => {
    const html = renderToStaticMarkup(
      <Composer draftKey="t" placeholder="Message fai" members={[]} allowEveryone={false} onSend={() => undefined} />
    )
    expect(html).toContain('aria-label="Send message"')
    expect(html).not.toContain('>Send<')
  })

  it('shows a bot role in the header and no model id on a tool card or trail', () => {
    expect(dmHeaderRole(fai)).toBe('Chief of staff')
    expect(dmHeaderRole({ ...fai, label: 'Main bot' })).toBeUndefined()
    const memory = entry({
      kind: 'tool-call',
      author: { kind: 'bot', botId: fai.id },
      toolCall: {
        callId: 'mem',
        toolName: 'update_memory',
        title: 'Saved to memory',
        input: { content: 'Launch is planned for Thursday.' },
        status: 'done',
        resultText: 'Saved: Launch is planned for Thursday.'
      }
    })
    const card = renderToStaticMarkup(<ToolCallRow entry={memory} />)
    expect(card).toContain('Saved to memory')
    expect(card).not.toMatch(RAW_TOOL)
    const trail = renderToStaticMarkup(
      <ChatTrail bot={fai} entries={[memory]} title="Can you keep an eye on the launch checklist this week?" />
    )
    expect(trail).toContain('Saved to memory')
    expect(trail).toContain('fai')
    expect(trail).toContain('Can you keep an eye on the launch checklist this week?')
    expect(trail).not.toMatch(RAW_TOOL)
  })
})

describe('dark affectUI theme', () => {
  const css = readFileSync(resolve(root, 'src/renderer/src/index.css'), 'utf8')
  const card = readFileSync(resolve(root, 'src/renderer/src/components/ui/tool-call-card-clean.tsx'), 'utf8')
  const trail = readFileSync(resolve(root, 'src/renderer/src/components/ui/agent-trail-clean.tsx'), 'utf8')

  it('overrides every amber, orange or purple affectUI token used in dark mode', () => {
    const names = new Set<string>()
    for (const source of [card, trail]) {
      for (const line of source.split('\n')) {
        if (!AMBER.test(line) && !PURPLE.test(line) && !line.includes('--aui-orange') && !line.includes('--aui-warning')) continue
        const assigned = /(--[\w-]+)\s*:/.exec(line)
        if (assigned?.[1]) names.add(assigned[1])
      }
    }
    expect(names.size).toBeGreaterThan(0)
    expect(css).toMatch(/--aui-orange:\s*#2868f0/)
    expect(css).toMatch(/--aui-warning:\s*#8eb3ff/)
    for (const name of names) {
      const rule = new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*([^;]+);`, 'g')
      const values = [...css.matchAll(rule)].map((match) => match[1] ?? '')
      expect(values.length, name).toBeGreaterThan(0)
      expect(values.some((value) => !AMBER.test(value) && !PURPLE.test(value) && !value.includes('--aui-orange') && !value.includes('--aui-warning')), name).toBe(true)
    }
  })

  it('turns the new relay motion off when reduced motion is requested', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.handoff-relay\s*\{\s*animation:\s*none/)
    expect(card).toContain('@media (prefers-reduced-motion: reduce)')
    expect(trail).toContain('@media (prefers-reduced-motion: reduce)')
  })
})

const dm: Conversation = {
  id: 'c1',
  kind: 'dm',
  botIds: [fai.id],
  title: '',
  notes: '',
  lastEntryAt: 0,
  unreadCount: 0,
  createdAt: 0,
  updatedAt: 0
}

function toolEntry(id: string, title: string, toolName: string, status: ToolCallInfo['status'], input: unknown = {}, at = 1_000): Entry {
  return entry({
    id,
    kind: 'tool-call',
    author: { kind: 'bot', botId: fai.id },
    createdAt: at,
    updatedAt: at,
    toolCall: { callId: id, toolName, title, input, status }
  })
}

function pendingApproval(id: string, summary: string, input: unknown, at = 2_000): Entry {
  return entry({
    id,
    kind: 'approval',
    author: { kind: 'bot', botId: fai.id },
    text: summary,
    createdAt: at,
    updatedAt: at,
    approval: { approvalId: id, toolName: 'shell', summary, input, status: 'pending' }
  })
}

describe('reply context in the transcript', () => {
  const first = entry({ id: 'doha', kind: 'message', author: { kind: 'user' }, text: 'Chart for Doha' })
  const next = { ...first, id: 'lusail', text: 'Chart for Lusail' }
  const reply = entry({
    id: 'result', kind: 'message', author: { kind: 'bot', botId: fai.id },
    text: 'Your chart is ready.', replyToId: first.id, createdAt: 3_000
  })
  const saved = toolEntry('save', 'Saving a dashboard card', 'save_dashboard_card', 'done')

  async function transcript(entries: Entry[], conv = dm) {
    installTestDom()
    useData.setState({
      bots: [fai, iris], botMap: bots, live: {}, entries: { [conv.id]: entries },
      settings: { botColorInChat: false } as never
    })
    const { createRoot } = await import('react-dom/client')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(<Transcript conv={conv} scrollRef={{ current: null }} empty={null} />))
      return host.textContent
    } finally {
      await act(async () => root.unmount())
      document.body.removeChild(host)
    }
  }

  it('omits obvious direct quotes before and after a tool, including streaming text', async () => {
    const text = await transcript([first, reply, next, saved, { ...reply, id: 'second', replyToId: next.id, isStreaming: true }])
    expect(text).not.toContain('Replying to')
    expect(text).toContain('Saving a dashboard card')
    expect(text).toContain('Your chart is ready.')
    expect(reply.replyToId).toBe(first.id)
  })

  it('does not repeat a single prompt in the progress heading, even while asking for permission', async () => {
    const waiting = toolEntry('run', 'Running a command', 'shell', 'running', { command: 'npm test' })
    const approval = pendingApproval('ask', 'Run npm test', { command: 'npm test' })
    const pending = await transcript([first, waiting, approval])
    expect(pending.split(first.text)).toHaveLength(2)
    expect(pending).toContain('Waiting for approval')
    const read = toolEntry('list', 'Checking the dashboard', 'list_dashboard_cards', 'done')
    const done = await transcript([first, saved, read, reply])
    expect(done.split(first.text)).toHaveLength(2)
    expect(done).toContain('Progress')
    expect(done).toContain('Checking the dashboard')
    const group: Conversation = { ...dm, kind: 'group', botIds: [fai.id, iris.id] }
    expect((await transcript([first, saved, read], group)).split(first.text)).toHaveLength(3)
  })

  it('keeps the original context for older questions, queued messages and missing history', async () => {
    expect(await transcript([first, next, reply])).toContain('Replying to You: Chart for Doha')
    expect(await transcript([first, next, { ...reply, replyToId: next.id }])).toContain('Replying to You: Chart for Lusail')
    expect(await transcript([reply])).toContain('Replying to an earlier message')
  })

  it('quotes only the late answer when the same bot switches back to an older topic', async () => {
    const current = { ...reply, id: 'current', replyToId: next.id }
    const late = { ...reply, id: 'late', text: 'An update on Doha.' }
    const text = await transcript([first, reply, next, saved, current, late])
    expect(text).toContain('Replying to You: Chart for Doha')
    expect(text).not.toContain('Replying to You: Chart for Lusail')
  })

  it('keeps group, specialist and explicit user replies identifiable', async () => {
    const group: Conversation = { ...dm, kind: 'group', botIds: [fai.id, iris.id] }
    expect(await transcript([first, reply], group)).toContain('Replying to You: Chart for Doha')
    expect(await transcript([first, { ...reply, author: { kind: 'bot', botId: iris.id } }])).toContain('Replying to You')
    expect(await transcript([first, { ...reply, createdAt: first.createdAt + 3_600_000 }])).toContain('Replying to You')
    expect(await transcript([first, reply, { ...next, replyToId: reply.id }])).toContain('Replying to fai: Your chart is ready.')
  })

  it('preserves context during a handoff before the exchange summary arrives', async () => {
    const pending = vi.spyOn(exchangeActivity, 'useExchangeSummaries').mockReturnValue(new Map())
    try {
      const handoff = toolEntry('handoff', 'Messaging Iris', 'send_to_agent', 'done', { to: '@iris' })
      expect(await transcript([first, handoff, reply])).toContain('Replying to You: Chart for Doha')
    } finally {
      pending.mockRestore()
    }
  })
})

describe('trail and approval are one unit', () => {
  async function mountTurn(entries: Entry[], prompt: string) {
    installTestDom()
    useData.setState({
      bots: [fai],
      botMap: new Map([[fai.id, fai]]),
      live: {},
      settings: { botColorInChat: false } as never
    })
    const { createRoot } = await import('react-dom/client')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const view = createRoot(host)
    await act(async () => {
      view.render(<AuthorRun author={{ kind: 'bot', botId: fai.id }} entries={entries} conv={dm} prompt={prompt} />)
    })
    return {
      host,
      async close() {
        await act(async () => view.unmount())
      }
    }
  }

  it('keeps a declined request in a single closed row with its details available', async () => {
    const input = { command: 'npm test', flags: [{ name: 'unit', enabled: true }] }
    const tool = toolEntry('tool', 'Running a command', 'shell', 'denied', input)
    const decision = pendingApproval('request', 'Run `npm test`', { flags: [{ enabled: true, name: 'unit' }], command: input.command })
    decision.approval = { ...decision.approval!, status: 'resolved', decision: 'deny' }
    const view = await mountTurn([tool, decision], 'Check this project')
    try {
      const button = view.host.querySelector('[aria-expanded]')!
      expect(view.host.querySelector('pre')).toBeNull()
      expect(button.textContent).toContain('Run npm test')
      expect(button.textContent).toContain('Denied')
      expect(button.getAttribute('aria-expanded')).toBe('false')
      expect(view.host.textContent).not.toMatch(/failed|allow once/i)
      expect(view.host.textContent?.match(/Denied/g)).toHaveLength(1)
      await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
      expect(button.getAttribute('aria-expanded')).toBe('true')
      expect(view.host.querySelector('pre')?.textContent).toContain('command')
    } finally { await view.close() }
  })

  it('shows each matching denial only once in a multi-step task and retains independent decisions', async () => {
    const stopped = (id: string, command: string) => {
      const tool = toolEntry(id, 'Running a command', 'shell', 'denied', { command })
      const request = pendingApproval('deny-' + id, 'Run ' + command, { command })
      request.approval = { ...request.approval!, status: 'resolved', decision: 'deny' }
      return [tool, request] as const
    }
    const first = stopped('check', 'npm test')
    const second = stopped('build', 'npm run build')
    const expired = pendingApproval('expired', 'Read the checklist', {})
    expired.approval = { ...expired.approval!, status: 'expired' }
    const unrelated = stopped('other', 'npm run lint')[1]
    const view = await mountTurn([...first, ...second, expired, unrelated], 'Check the project')
    try {
      const titles = [...view.host.querySelectorAll('.ui-atrc__title')].map(node => node.textContent)
      expect(titles).toEqual(['Run npm test', 'Run npm run build'])
      expect(view.host.textContent?.match(/Denied/g)).toHaveLength(1)
      expect(view.host.textContent).toContain('Run npm run lint')
      expect(view.host.textContent).toContain('Approval expired')
      expect(view.host.textContent).toContain('Read the checklist')
      expect(first[0].toolCall?.title).toBe('Running a command')
    } finally { await view.close() }
  })

  it('keeps decisions separate when parallel calls have indistinguishable inputs', async () => {
    const input = { command: 'npm test' }
    const left = toolEntry('a', 'Testing the first change', 'shell', 'denied', input)
    const right = toolEntry('b', 'Testing the second change', 'shell', 'denied', { ...input })
    const denial = pendingApproval('one', 'Review the first change', input)
    denial.approval = { ...denial.approval!, status: 'resolved', decision: 'deny' }
    const second = pendingApproval('two', 'Review the second change', input)
    second.approval = { ...second.approval!, status: 'resolved', decision: 'deny' }
    const view = await mountTurn([left, right, denial, second], 'Test both changes')
    try {
      const titles = [...view.host.querySelectorAll('.ui-atrc__title')].map(node => node.textContent)
      expect(titles).toEqual(['Testing the first change', 'Testing the second change'])
      expect(view.host.textContent).toContain('Review the first change')
      expect(view.host.textContent).toContain('Review the second change')
      expect(view.host.textContent?.match(/Denied/g)).toHaveLength(2)
    } finally { await view.close() }
  })

  it('retains an unrelated decision beside an independently blocked call', async () => {
    const tool = toolEntry('tool', 'Running a command', 'shell', 'denied', { command: 'npm run', args: ['test', 'build'] })
    const other = pendingApproval('other', 'Run the build', { command: 'npm run', args: ['build', 'test'] })
    other.approval = { ...other.approval!, status: 'resolved', decision: 'deny' }
    const view = await mountTurn([tool, other], 'Check this project')
    try {
      expect(view.host.querySelector('[aria-expanded]')?.textContent).not.toContain('Run the build')
      expect(view.host.textContent).toContain('Run the build')
      expect(view.host.textContent).not.toMatch(/failed/i)
    } finally { await view.close() }
  })

  it.each([['cancelled', 'Stopped'], ['error', 'Failed']] as const)('describes a %s call accurately', (state, label) => {
    const tool = toolEntry('tool', 'Reading a file', 'read_file', state)
    const html = renderToStaticMarkup(<ToolCallRow entry={tool} />)
    expect(html).toContain('>' + label + '<')
    if (state === 'cancelled') expect(html).not.toMatch(/>Failed<|failed: Stopped/)
    else expect(html).toContain('The tool call failed.')
  })

  it('labels partial work and later questions without resurfacing a prior draft or internal IDs', () => {
    const step = toolEntry('step', 'Task review', 'review_work', 'done')
    const receipt = { id: 'hidden-id', state: 'review', objective: 'البوابة', revision: 2, partial: true, result: 'Earlier draft' }
    step.toolCall!.resultText = JSON.stringify(receipt)
    const steps = () => JSON.stringify(trailSteps([step], 'fai'))
    expect(steps()).toContain('البوابة · Revision 2 · Ready for review · Partial result')
    step.toolCall!.resultText = JSON.stringify({ ...receipt, state: 'needs_input', revision: 4, question: 'Which gate?' })
    expect(steps()).toContain('Needs your answer · Which gate?')
    expect(steps()).not.toMatch(/hidden-id|Earlier draft|Partial result/)
    step.toolCall!.status = 'error'
    step.toolCall!.resultText = 'Input not available'
    expect(steps()).toContain('Input not available')
  })

  it('keeps two pending approvals under one trail', async () => {
    const prompt = 'Great. Run the test suite before we ship.'
    const saved = toolEntry('mem', 'Saved to memory', 'update_memory', 'done', { content: 'Thursday' }, 1_000)
    const messaged = toolEntry('iris', 'Messaged Iris', 'send_to_agent', 'done', { to: '@iris' }, 2_000)
    const empty = pendingApproval('ap-empty', 'Run the test suite before we ship.', {}, 3_000)
    const running = toolEntry('call-shell', 'Running a command', 'shell', 'running', { command: 'npm test', cwd: 'C:\\work' }, 4_000)
    const command = pendingApproval('ap-real', 'Run `npm test` in `C:\\work`', { command: 'npm test', cwd: 'C:\\work' }, 5_000)
    const steps = trailSteps([saved, messaged, empty, running, command], 'fai', 'Needs your input')
    expect(steps.map((step) => step.title)).toEqual(['Saved to memory', 'Messaged Iris', 'Waiting for approval'])
    expect(steps.filter((step) => step.state === 'waiting')).toHaveLength(1)
    expect(steps.filter((step) => step.state === 'done').map((step) => step.title)).toEqual(['Saved to memory', 'Messaged Iris'])
    const view = await mountTurn([saved, messaged, empty, running, command], prompt)
    const units = [...view.host.querySelectorAll('[data-trail-unit]')]
    expect(units).toHaveLength(1)
    const unit = units[0]
    const titles = [...(unit?.querySelectorAll('.ui-atrc__task') ?? [])].map((node) => node.textContent)
    expect(titles).toEqual([prompt])
    expect([...(unit?.querySelectorAll('.ui-atrc__title') ?? [])].map((node) => node.textContent)).toEqual([
      'Saved to memory',
      'Messaged Iris',
      'Waiting for approval'
    ])
    const waiting = [...(unit?.querySelectorAll('.ui-atrc__badge') ?? [])].filter((node) => node.textContent?.includes('Needs you'))
    expect(waiting).toHaveLength(1)
    const questions = [...(unit?.querySelectorAll('[data-trail-approval]') ?? [])]
    expect(questions).toHaveLength(2)
    expect(questions[0]?.getAttribute('data-approval')).toBe('ap-empty')
    expect(questions[0]?.textContent).toContain('This request has no command.')
    expect(questions[0]?.textContent).not.toContain('npm test')
    expect(questions[1]?.getAttribute('data-approval')).toBe('ap-real')
    expect(questions[1]?.textContent).toContain('npm test')
    expect(questions[1]?.textContent).toContain('Run npm test in C:\\work')
    expect(questions[1]?.textContent).not.toContain('`')
    expect(questions[1]?.textContent).not.toContain('This request has no command.')
    expect(view.host.querySelector('.ui-tclc')).toBeNull()
    expect(unit?.textContent).not.toContain('Needs your input')
    expect(unit?.textContent).not.toContain('Running a command')
    const css = readFileSync(resolve(root, 'src/renderer/src/index.css'), 'utf8')
    expect(css).toMatch(/\.trail-unit\s*\{[^}]*box-shadow/)
    expect(css).toMatch(/\.trail-unit \.ui-atrc\s*\{[^}]*box-shadow:\s*none/)
    expect(css).toMatch(/\.trail-unit \.ui-apc__card\s*\{[^}]*box-shadow:\s*none/)
    expect(css).toMatch(/\.trail-unit \.ui-apc\[data-actions="card"\] \.ui-apc__card\s*\{[^}]*box-shadow:\s*none/)
    expect(css).toMatch(/\.trail-unit \.ui-apc\[data-actions="card"\] \.ui-apc__label\s*\{[^}]*padding-left:\s*60px/)
    await view.close()
  })

  it.each(['allow_once', 'always'] as const)('shows only the process after %s, even when the tool fails', async (decision) => {
    const request = pendingApproval('grant', 'Review the test command.', { command: 'npm test' })
    request.approval = { ...request.approval!, status: 'resolved', decision }
    const tool = toolEntry('test', 'Running a command', 'shell', 'running', { command: 'npm test' })
    const saved = toolEntry('note', 'Saved to memory', 'update_memory', 'done')
    const active = await mountTurn([tool, request], 'Run the tests')
    expect(active.host.querySelector('.ui-tclc')).not.toBeNull()
    expect(active.host.textContent).not.toMatch(/allowed|review the test command|needs you/i)
    await active.close()

    const failed = { ...tool, toolCall: { ...tool.toolCall!, status: 'error' as const } }
    const entries = [saved, failed, request]
    expect(trailSteps(entries, 'fai').map(step => step.state)).toEqual(['done', 'failed'])
    const finished = await mountTurn(entries, 'Run the tests')
    expect(finished.host.querySelectorAll('.ui-atrc__title')).toHaveLength(2)
    expect(finished.host.textContent).not.toMatch(/allowed|review the test command|needs you/i)
    expect(request.approval.decision).toBe(decision)
    await finished.close()
  })

  it('keeps an independent pending request visible when another request was allowed', async () => {
    const allowed = pendingApproval('first', 'Previous request', { command: 'npm test' })
    allowed.approval = { ...allowed.approval!, status: 'resolved', decision: 'allow_once' }
    const second = pendingApproval('second', 'New request', { command: 'npm test' })
    const tool = toolEntry('test', 'Running a command', 'shell', 'running', { command: 'npm test' })
    const view = await mountTurn([allowed, tool, second], 'Run again')
    expect(view.host.querySelectorAll('[data-trail-approval]')).toHaveLength(1)
    expect(view.host.querySelector('[data-trail-approval]')?.getAttribute('data-approval')).toBe('second')
    expect(view.host.textContent).toContain('New request')
    expect(view.host.textContent).not.toContain('Previous request')
    expect(view.host.querySelectorAll('.ui-atrc__title')).toHaveLength(1)
    await view.close()
  })

  it('does not invent a waiting row for an unpaired approval', async () => {
    const empty = pendingApproval('ap-empty', 'Run the test suite before we ship.', {})
    expect(trailSteps([empty], 'fai').filter((step) => step.state === 'waiting')).toHaveLength(0)
    expect(runningApprovalPairs([empty])).toEqual([])
    const view = await mountTurn([empty], 'Great. Run the test suite before we ship.')
    expect(view.host.querySelectorAll('[data-trail-unit]')).toHaveLength(1)
    expect(view.host.querySelectorAll('.ui-atrc__title')).toHaveLength(0)
    expect(view.host.textContent).not.toContain('Needs you')
    expect(view.host.textContent).toContain('This request has no command.')
    expect(view.host.querySelectorAll('[data-trail-approval]')).toHaveLength(1)
    await view.close()
  })

  it('pairs one running call with at most one same-command approval', () => {
    const empty = pendingApproval('ap-empty', 'Run the test suite before we ship.', {}, 1_000)
    const running = toolEntry('call-shell', 'Running a command', 'shell', 'running', { command: 'npm test', cwd: 'C:\\work' }, 2_000)
    const command = pendingApproval('ap-real', 'Run `npm test` in `C:\\work`', { command: 'npm test', cwd: 'C:\\work' }, 3_000)
    const again = pendingApproval('ap-again', 'Run `npm test` again', { command: 'npm test' }, 4_000)
    const other = pendingApproval('ap-ls', 'List the folder', { command: 'ls' }, 5_000)
    const listed = toolEntry('call-ls', 'Running a command', 'shell', 'running', { command: 'ls' }, 6_000)
    expect(runningApprovalPairs([empty, running, command, again, other, listed])).toEqual([
      { callId: 'call-shell', approvalId: 'ap-real' },
      { callId: 'call-ls', approvalId: 'ap-ls' }
    ])
    expect(runningApprovalPairs([running, command, again]).map((pair) => pair.approvalId)).toEqual(['ap-real'])
  })

  it('uses the real step titles once, and one needs-you wording', () => {
    const saved = toolEntry('mem', 'Saved to memory', 'update_memory', 'done', { content: 'Thursday' }, 1_000)
    const messaged = toolEntry('iris', 'Messaged Iris', 'send_to_agent', 'done', { to: '@iris' }, 2_000)
    const running = toolEntry('shell', 'Running a command', 'shell', 'running', { command: 'npm test' }, 3_000)
    const approval = pendingApproval('ap', 'Run the test suite before we ship.', { command: 'npm test' }, 4_000)
    const steps = trailSteps([saved, messaged, running, approval], 'fai', 'Needs your input')
    expect(steps.map((step) => step.title)).toEqual(['Saved to memory', 'Messaged Iris', 'Waiting for approval'])
    expect(steps.filter((step) => step.state === 'waiting')).toHaveLength(1)
    const html = renderToStaticMarkup(<ChatTrail bot={fai} entries={[saved, messaged, running, approval]} title="Great. Run the test suite before we ship." activity="Needs your input" />)
    expect(html).toContain('Saved to memory')
    expect(html).toContain('Messaged Iris')
    expect(html).toContain('Waiting for approval')
    expect(html).not.toContain('Running a command')
    expect(html).toContain('Needs you')
    expect(html).not.toContain('Needs your input')
  })

  it('does not cut a trail title in the middle of a word', () => {
    const css = readFileSync(resolve(root, 'src/renderer/src/index.css'), 'utf8')
    expect(css).toMatch(/\.ui-atrc__task\s*\{[^}]*white-space:\s*normal/)
    const title = 'Can you keep an eye on the launch checklist this week? Thursday is the date.'
    const html = renderToStaticMarkup(
      <ChatTrail bot={fai} entries={[toolEntry('mem', 'Saved to memory', 'update_memory', 'done'), toolEntry('iris', 'Messaged Iris', 'send_to_agent', 'done')]} title={title} />
    )
    expect(html).toContain(title)
    expect(html).not.toContain('launch ch…')
  })

  it('shows a one-step turn once, as the tool card', async () => {
    const saved = toolEntry('mem', 'Saved to memory', 'update_memory', 'done', { content: 'Thursday' })
    const reply = entry({
      id: 'reply',
      kind: 'message',
      author: { kind: 'bot', botId: fai.id },
      text: 'Will do. I saved Thursday as the launch date.',
      createdAt: 2_000,
      updatedAt: 2_000
    })
    const view = await mountTurn([saved, reply], 'Can you keep an eye on the launch checklist this week? Thursday is the date.')
    expect(view.host.querySelector('.ui-atrc')).toBeNull()
    expect(view.host.textContent).toContain('Saved to memory')
    expect(view.host.textContent).toContain('Will do. I saved Thursday as the launch date.')
    expect(view.host.querySelectorAll('.ui-tclc')).toHaveLength(1)
    expect(view.host.querySelector('.ui-tclc__time')?.textContent ?? '').toBe('')
    await view.close()
  })
})

describe('tool call card registry', () => {
  it('matches the fetched affectUI file byte for byte', () => {
    const file = readFileSync(resolve(root, 'src/renderer/src/components/ui/tool-call-card-clean.tsx'))
    expect(createHash('sha256').update(file).digest('hex')).toBe('cc8f4c7a581e0c7fd7d05faa63122d06d01542e71c4df75dd0a88f1365c839ff')
  })
})
