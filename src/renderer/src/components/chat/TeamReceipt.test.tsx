import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot, Conversation, Entry, ToolCallInfo } from '@shared/domain'
import { requestCallId, type TeamReceipt } from '@shared/team'
import { liveKey, setBots, useData } from '../../store/data'
import { useUi } from '../../store/ui'
import { RelayRow } from './ExchangeActivity'
import { MessageBubble } from './MessageBubble'
import { installTestDom } from './test-dom'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('../../lib/bridge', () => ({ invoke, on: vi.fn() }))

const bot = (id: string, handle: string, name = 'Reviewer') =>
  ({ id, handle, name, avatar: { color: 'blue', shape: 'blob' } } as Bot)
const lead = bot('lead', 'fai', 'fai')
const first = bot('one', 'numbers')
const second = bot('two', 'words')
const chat = { id: 'chat', kind: 'dm', botIds: [lead.id] } as Conversation
const pair = { id: 'pair', kind: 'exchange', botIds: [lead.id, first.id] } as Conversation
const team: TeamReceipt = {
  coordinatorId: lead.id,
  requests: [
    { botId: first.id, handle: first.handle, mode: 'ask', brief: 'Check the sum.', files: [1] },
    { botId: second.id, handle: second.handle, mode: 'assign', brief: 'راجع النص', deliverable: 'One headline', files: [] }
  ]
}
const user: Entry = {
  id: 'saved', conversationId: chat.id, kind: 'message', seq: 1, author: { kind: 'user' },
  text: 'Ask the reviewers', mentions: [lead.id], mentionsEveryone: false,
  attachments: ['private.txt', 'numbers.csv'].map(name => ({ id: name, name, path: '/private/' + name, mimeType: 'text/plain', sizeBytes: 8 })),
  meta: { team }, isStreaming: false, createdAt: 10, updatedAt: 10
}
const one = { ...user, meta: { team: { ...team, requests: team.requests.slice(0, 1) } } }
const card = (i: number, patch: Partial<ToolCallInfo>): Entry => ({
  ...user, id: 'tool-' + i, seq: i + 2, createdAt: 20, author: { kind: 'bot', botId: lead.id }, kind: 'tool-call',
  meta: undefined, attachments: [], toolCall: {
    callId: requestCallId(user.id, i), status: 'running', title: 'Request', toolName: i ? 'assign_to_agent' : 'send_to_agent',
    input: { to: team.requests[i]!.botId, message: 'Hidden tool input' }, ...patch
  }
})
const answered = card(0, { status: 'done', resultText: 'The total is seven.', exchangeConversationId: pair.id })
const draft = { text: 'Current draft', attachmentPaths: ['other.md'], replyToId: 'existing' }

let root: Root
let host: HTMLElement
beforeEach(async () => {
  installTestDom()
  setBots([lead, first, second])
  useData.setState({ conversations: [chat, pair], entries: {}, live: {}, failed: {} })
  useUi.setState({ route: { kind: 'conversation', id: chat.id }, drafts: { [chat.id]: draft } })
  invoke.mockReset()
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

function render(entry: Entry, cards: Entry[]) {
  useData.setState({ entries: { [chat.id]: [entry, ...cards] } })
  return act(async () => root.render(<MessageBubble entry={entry} conv={chat} first />))
}

const toggle = () => [...host.querySelectorAll('button')].find(el => el.textContent?.includes('specialists') || el.textContent?.includes('Request to'))
const details = () => host.querySelector<HTMLElement>('[aria-label="Specialist requests"]')
async function click(button: HTMLElement) {
  await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

it('keeps mixed outcomes collapsed and shows only approved filenames, with separate briefs for namesakes', async () => {
  await render(user, [answered, card(1, { status: 'denied', resultText: 'Permission declined' })])
  expect(toggle()?.textContent).toContain('2 specialists · 1 answered · 1 denied')
  expect(toggle()?.getAttribute('aria-expanded')).toBe('false')
  expect(host.textContent).not.toContain('Check the sum.')
  await click(toggle()!)
  const section = details()!
  expect(toggle()?.getAttribute('aria-controls')).toBe(section.id)
  const [question, assignment] = [...section.querySelectorAll('li')].map(item => item.textContent)
  for (const value of ['Reviewer @numbers', 'Question', 'Check the sum.', 'numbers.csv', 'The total is seven.']) expect(question).toContain(value)
  for (const value of ['Reviewer @words', 'Assignment', 'راجع النص', 'One headline', 'None', 'Permission declined', 'again with @']) expect(assignment).toContain(value)
  expect(assignment).not.toContain('numbers.csv')
  for (const hidden of ['private.txt', '/private/', 'Hidden tool input']) expect(section.textContent).not.toContain(hidden)
  expect(section.querySelector('button')).toBeNull()
  await act(async () => { section.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(details()).toBeNull()
  expect(document.activeElement).toBe(toggle())
  expect(useUi.getState().drafts[chat.id]).toEqual(draft)
  expect(invoke).not.toHaveBeenCalled()
})

it('retains original handles after renames and never attributes a deleted bot to a replacement', async () => {
  setBots([lead, { ...first, handle: 'totals' }, bot('replacement', 'words', 'Replacement')])
  await render(user, [answered])
  await click(toggle()!)
  expect(details()?.textContent).toContain('Reviewer @totals')
  expect(details()?.textContent).toContain('Requested as @numbers')
  expect(details()?.textContent).toContain('Removed bot · @words')
  expect(details()?.textContent).not.toContain('Replacement')
  expect(details()?.textContent).toContain('Check progress before making another request')
})

it('treats old running cards as unconfirmed until the same coordinator has fresh activity', async () => {
  await render(one, [card(0, {})])
  expect(toggle()?.textContent).toContain('Unconfirmed')
  const key = liveKey(chat.id, lead.id)
  const state = { botId: lead.id, conversationId: chat.id, phase: 'tool' as const, updatedAt: 30 }
  await act(async () => useData.setState({ live: { [key]: state } }))
  expect(toggle()?.textContent).toContain('In progress')
  await act(async () => useData.setState({ live: { [key]: { ...state, phase: 'waiting' } } }))
  expect(toggle()?.textContent).toContain('Waiting')
  await act(async () => useData.setState({ live: { [key]: { ...state, stale: true } } }))
  expect(toggle()?.textContent).toContain('Unconfirmed')
  await act(async () => useData.setState({ live: { [key]: state }, entries: { [chat.id]: [one, card(0, {}), card(1, {})] } }))
  expect(toggle()?.textContent).toContain('Unconfirmed')
  await act(async () => useData.setState({ entries: { [chat.id]: [one, answered] } }))
  expect(toggle()?.textContent).toContain('Answered')
})

it('never uses the wrong chat, tool, author, target, duplicated call ID or similarly named request', async () => {
  const other = { status: 'done', resultText: 'Unrelated' } as const
  await render(one, [
    { ...answered, conversationId: 'foreign' },
    { ...answered, author: { kind: 'bot', botId: second.id } },
    card(0, { ...other, callId: 'request-saved-01' }),
    card(0, { ...other, input: { to: second.id } })
  ])
  await click(toggle()!)
  expect(details()?.textContent).toContain('No update')
  expect(details()?.textContent).not.toContain('Unrelated')
  await act(async () => useData.setState({ entries: { [chat.id]: [one, card(0, { ...other, toolName: 'write_file' })] } }))
  expect(details()?.textContent).not.toContain('Unrelated')
  await act(async () => useData.setState({ entries: { [chat.id]: [one, answered, { ...card(0, other), id: 'conflict' }] } }))
  expect(details()?.textContent).toContain('No update')
  expect(details()?.textContent).not.toContain('seven')
})

it('keeps interrupted and partial evidence separate from an answer and offers no dispatch or draft replacement', async () => {
  await render(user, [
    card(0, { status: 'error', resultText: 'Outcome unknown after interruption. Partial text: <img src="x">' }),
    card(1, { status: 'cancelled' })
  ])
  await click(toggle()!)
  expect(details()?.textContent).toContain('Verify what happened before trying again')
  expect(details()?.textContent).toContain('Partial text')
  expect(details()?.textContent).toContain('Stopped')
  expect(details()?.textContent).not.toContain('Answer preview')
  expect(details()?.querySelector('img')).toBeNull()
  expect(details()?.querySelector('button')).toBeNull()
  expect(invoke).not.toHaveBeenCalled()
  expect(useUi.getState().drafts[chat.id]).toEqual(draft)
})

it('opens only the matching inline exchange on demand and leaves shared pair history alone', async () => {
  useData.setState({ entries: { [chat.id]: [one, answered] } })
  await act(async () => root.render(<>
    <MessageBubble entry={one} conv={chat} first />
    <RelayRow bots={useData.getState().botMap} row={{ anchorId: answered.id, callerId: lead.id, botIds: pair.botIds, messageCount: 1, active: false }}
      messages={[{ id: 'answer', conversationId: pair.id, authorId: first.id, recipientId: lead.id, text: 'Scoped reply', isStreaming: false, createdAt: 35 }]} />
  </>))
  const relay = host.querySelector<HTMLButtonElement>('[id="exchange-tool-0"]')!
  const scrollIntoView = vi.fn()
  let visible = false
  Object.assign(relay, { getClientRects: () => visible ? [1] : [], scrollIntoView, click: () => relay.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  await click(toggle()!)
  expect(details()?.querySelector('button')).toBeNull()
  visible = true
  await act(async () => useData.setState({ conversations: [chat, { ...pair, botIds: [lead.id, second.id] }] }))
  expect(details()?.querySelector('button')).toBeNull()
  await act(async () => useData.setState({ conversations: [chat, pair] }))
  expect(host.textContent).not.toContain('Scoped reply')
  const link = host.querySelector<HTMLButtonElement>('[aria-label="View exchange with @numbers"]')!
  await click(link)
  expect(host.textContent).toContain('Scoped reply')
  expect(document.activeElement).toBe(relay)
  expect(scrollIntoView).toHaveBeenCalled()
  await click(link)
  expect(relay.getAttribute('aria-expanded')).toBe('true')
  expect(useUi.getState().route).toEqual({ kind: 'conversation', id: chat.id })
  expect(invoke).not.toHaveBeenCalled()
})

it('keeps ordinary messages unchanged and never resends a failed local team request as a plain message', async () => {
  useData.setState({ failed: { client: 'Send interrupted' } })
  const local = { ...one, id: 'local-client', clientNonce: 'client' }
  await render(local, [])
  expect(toggle()).toBeUndefined()
  expect(host.textContent).toContain('Send unconfirmed')
  expect(host.textContent).not.toContain('Resend')
  await act(async () => root.render(<MessageBubble entry={{ ...one, clientNonce: 'client' }} conv={chat} first />))
  expect(toggle()).toBeDefined()
  expect(host.textContent).not.toContain('Send unconfirmed')
  expect(host.textContent).not.toContain('Resend')
  await act(async () => root.render(<MessageBubble entry={{ ...local, meta: undefined }} conv={chat} first />))
  expect(host.textContent).toContain('Resend')
  expect(toggle()).toBeUndefined()
})
