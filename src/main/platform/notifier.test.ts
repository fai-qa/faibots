import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Entry } from '@shared/domain'
import { openStore, type PlatformStore } from '../store'
import { createNotifier } from './notifier'

describe('notifier', () => {
  let store: PlatformStore
  let focused: boolean
  let shown: { title: string; body: string; urgent: boolean; conversationId: string }[]
  let notifier: ReturnType<typeof createNotifier>

  beforeEach(() => {
    store = openStore(':memory:', { homeDir: '/tmp' })
    focused = false
    shown = []
    notifier = createNotifier({ store, redact: text => text.replace('fixture-secret', 'redacted'),
      isWindowFocused: () => focused, show: (n) => shown.push(n) })
  })
  afterEach(() => store.close())

  const reply = (conversationId: string, botId: string, text: string, isStreaming = false): Entry => ({
    id: Math.random().toString(), conversationId, seq: 1, kind: 'message', author: { kind: 'bot', botId }, text,
    mentions: [], mentionsEveryone: false, attachments: [], isStreaming, createdAt: 0, updatedAt: 0
  })
  const phase = (conversationId: string, botId: string, p: 'thinking' | 'typing' | 'idle') =>
    notifier.onEvent('bot:state', { state: { botId, conversationId, phase: p, updatedAt: 0 } })
  function deliver(entry: Entry, triggerEntryId?: string) {
    if (entry.author.kind !== 'bot') throw Error('Expected a bot reply')
    store.entries.append(entry)
    const ids = { botId: entry.author.botId, conversationId: entry.conversationId, entryId: entry.id, triggerEntryId }
    notifier.onEvent('turn:replied', ids)
    return notifier.reply(ids)
  }

  it('notifies once when a bot finishes a reply while the window is unfocused', () => {
    const bot = store.bots.create({ name: 'Researcher' })
    const dm = store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    phase(dm.id, bot.id, 'thinking')
    notifier.onEvent('conv:entry', { entry: reply(dm.id, bot.id, 'partial', true) })
    const post = reply(dm.id, bot.id, '**Found** three sources')
    notifier.onEvent('conv:entry', { entry: post })
    phase(dm.id, bot.id, 'idle')
    phase(dm.id, bot.id, 'idle')
    expect(shown).toEqual([])
    deliver(post)
    expect(shown).toEqual([{ title: 'Researcher replied', body: 'Found three sources', urgent: false, conversationId: dm.id }])
  })

  it('uses a readable fallback when formatting leaves an empty preview', () => {
    const bot = store.bots.create({ name: 'Ops' })
    const conversation = store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    deliver(reply(conversation.id, bot.id, '***'))
    const ctx = { bot, conversation, turnId: 't', callId: 'c', signal: new AbortController().signal, chain: [], inGroup: false, workspaceDir: '/w' }
    notifier.onApproval({ approvalId: '1', state: 'pending', ctx, toolName: 'shell', summary: '___' })
    expect(shown.map(n => n.body)).toEqual(['Open faibots to read the reply.', 'Open faibots to review this request.'])
  })

  it('names the routine when its run finishes', () => {
    const bot = store.bots.create({ name: 'Stark' })
    const dm = store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    const task: Entry = {
      ...reply(dm.id, bot.id, 'Brief me'),
      author: { kind: 'system' },
      trigger: { kind: 'routine', routineId: 'r1', routineName: 'Morning brief', via: 'schedule' }
    }
    store.entries.append(task)
    notifier.onEvent('conv:entry', { entry: task })
    deliver(reply(dm.id, bot.id, 'Already in progress'))
    deliver(reply(dm.id, bot.id, 'Three things today'), task.id)
    deliver(reply(dm.id, bot.id, 'Sure'))
    expect(shown.map((n) => n.title)).toEqual(['Stark replied', 'Morning brief: Stark finished', 'Stark replied'])
  })

  it('keeps private replies and project names off both desktop surfaces', () => {
    const bot = store.bots.create({ name: 'Ops' })
    const dm = store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    const task = store.entries.append({
      ...reply(dm.id, bot.id, 'Private input'), author: { kind: 'system' },
      trigger: { kind: 'mission', projectId: 'p', projectName: 'Private name', artifactName: 'Private document' }
    })
    notifier.onEvent('conv:entry', { entry: task })
    expect(deliver(reply(dm.id, bot.id, 'Private result'), task.id)).toBeUndefined()
    for (const meta of [{ projectScoped: true }, { selectedResultEntryId: 'private' }]) {
      expect(deliver({ ...reply(dm.id, bot.id, 'Sensitive data'), meta })).toBeUndefined()
    }
    expect(shown).toEqual([])
    expect(deliver(reply(dm.id, bot.id, 'A fixture-secret'))?.text).toBe('A redacted')
    expect(shown).toMatchObject([{ title: 'Ops replied', body: 'A redacted' }])
    store.settings.update({ background: { ...store.settings.get().background, activityPreviews: false } })
    expect(deliver(reply(dm.id, bot.id, 'Hidden reply'))).toMatchObject({ text: undefined })
    expect(shown[1]?.body).toBe('Open faibots to read the reply.')
  })

  it('stays quiet when focused, disabled, passing, or in an exchange', () => {
    const a = store.bots.create({ name: 'A' })
    const quiet = store.bots.create({ name: 'Quiet', notify: false })
    const dm = store.conversations.create({ kind: 'dm', title: '', botIds: [a.id] })
    const ex = store.conversations.create({ kind: 'exchange', title: '', botIds: [a.id, quiet.id], origin: { conversationId: dm.id, entryId: 'e', fromBotId: a.id } })

    focused = true
    deliver(reply(dm.id, a.id, 'hi'))
    focused = false
    phase(dm.id, a.id, 'thinking'); phase(dm.id, a.id, 'idle') // passed: no message
    deliver(reply(ex.id, a.id, 'side chat'))
    deliver(reply(dm.id, a.id, 'streaming', true))
    const qdm = store.conversations.create({ kind: 'dm', title: '', botIds: [quiet.id] })
    deliver(reply(qdm.id, quiet.id, 'x'))
    store.settings.update({ notifications: { enabled: false, sound: true } })
    deliver(reply(dm.id, a.id, 'y'))
    expect(shown).toEqual([])
  })

  it('raises an urgent notification for approvals, pointing at the root conversation', () => {
    const a = store.bots.create({ name: 'Ops' })
    const b = store.bots.create({ name: 'Helper' })
    const group = store.conversations.create({ kind: 'group', title: 'Launch', botIds: [a.id, b.id] })
    const ex = store.conversations.create({ kind: 'exchange', title: '', botIds: [a.id, b.id], origin: { conversationId: group.id, entryId: 'e', fromBotId: a.id } })
    const ctx = { bot: b, conversation: ex, turnId: 't', callId: 'c', signal: new AbortController().signal, chain: [a.id], inGroup: false, workspaceDir: '/w' }
    notifier.onApproval({ approvalId: '1', state: 'pending', ctx, toolName: 'shell', summary: 'Run `npm test` in C:\\work' })
    notifier.onApproval({ approvalId: '1', state: 'resolved', ctx, toolName: 'shell', summary: 'x' })
    expect(shown).toEqual([{ title: 'Helper needs your OK', body: 'Run npm test in C:\\work', urgent: true, conversationId: group.id }])
    for (const scope of [{ projectScoped: true }, { projectResultTrigger: { entryId: 'p' } }]) {
      notifier.onApproval({ approvalId: '2', state: 'pending', ctx: { ...ctx, ...scope }, toolName: 'shell', summary: 'Private project text' })
      expect(shown.at(-1)).toMatchObject({ urgent: true, conversationId: group.id, body: 'Open faibots to review this request.' })
    }
    expect(shown).toHaveLength(3)
  })
})
