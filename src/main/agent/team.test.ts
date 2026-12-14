import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SendMessageRequest } from '@shared/ipc'
import type { Bot, Conversation } from '@shared/domain'
import type { SpecialistRequest } from '@shared/team'
import { createAttachmentStore } from '../attachments/attachments'
import { createHarness, type Harness } from './testing/fakes'
import { teamDirectory, teamReceipt } from './team'
import type { ToolResult } from '../contracts'

describe('explicit specialist requests', () => {
  let h: Harness, lead: Bot, reviewer: Bot, writer: Bot, dm: Conversation
  beforeEach(() => {
    h = createHarness({ attachments: dataDir => createAttachmentStore({ dataDir }) })
    for (const tool of h.runtime.assignments.tools()) h.services.tools.register(tool)
    lead = h.bot('fai', { isPrimary: true })
    reviewer = h.bot('Reviewer', { handle: 'numbers' })
    writer = h.bot('Reviewer', { handle: 'words' })
    dm = h.runtime.openDm(lead.id)
  })
  afterEach(async () => { await h.runtime.shutdown(); h.cleanup() })

  function ref(bot: Bot) {
    const { botId, revision } = teamDirectory(h.services).find(item => item.botId === bot.id)!
    return { botId, revision }
  }
  function ask(bot: Bot, patch?: Partial<SpecialistRequest>): SpecialistRequest {
    return { ...ref(bot), brief: 'Check 3 + 4', mode: 'ask', files: [], ...patch }
  }
  function message(...requests: SpecialistRequest[]): SendMessageRequest {
    return { conversationId: dm.id, text: 'Ask the reviewers', mentions: [], mentionsEveryone: false, clientNonce: 'once',
      attachmentPaths: [], team: { coordinator: ref(lead), requests } }
  }
  const entries = (conv: Conversation) => h.services.store.entries.since(conv.id, 0)
  const exchange = (bot: Bot) => h.services.store.conversations.findExchange(lead.id, bot.id)!

  it('refuses a stale receipt if the reviewed specialist was deleted', () => {
    const team = message(ask(writer)).team!
    h.services.store.bots.delete(writer.id)
    expect(() => teamReceipt(h.services.store, team, text => text)).toThrow(/unavailable|no longer|removed/i)
  })

  it('retains completed receipts when stopping a later assignment without synthesizing a new answer', async () => {
    let started!: () => void
    const running = new Promise<void>(resolve => { started = resolve })
    h.engine.script('numbers', api => api.say('First confirmed result'))
    h.engine.script('words', async api => { started(); await api.untilAborted() })
    await h.runtime.send(message(ask(reviewer), ask(writer)))
    await running
    h.runtime.stop(dm.id)
    await h.runtime.idle()
    expect(h.engine.turns.map(turn => turn.botId)).toEqual([reviewer.id, writer.id])
    const calls = entries(dm).flatMap(e => e.toolCall ? [e.toolCall] : [])
    expect(calls[0]).toMatchObject({ status: 'done', resultText: expect.stringContaining('First confirmed result') })
    expect(calls[1]?.status).toBe('error')
    expect(h.transcript(exchange(reviewer).id).at(-1)).toContain('First confirmed result')
  })

  it('uses persistent tool receipts, distinct briefs and just the approved attachments for namesakes', async () => {
    const first = join(h.services.dataDir, '..', 'numbers.csv')
    const second = join(h.services.dataDir, '..', 'draft.md')
    writeFileSync(first, 'a,b\n3,4')
    writeFileSync(second, 'Private notes')
    let nested: ToolResult | undefined, repeated: ToolResult | undefined
    h.engine.script('numbers', async api => {
      nested = await api.tool('send_to_agent', { to: writer.id, message: 'Forward this' })
      api.say('The total is seven.')
    }).script('words', api => api.say('Lead with the result.'))
    h.engine.script('fai', async api => {
      repeated = await api.tool('assign_to_agent', { to: reviewer.id, message: 'Repeat' })
      api.say('Total 7, lead with the result.')
    })
    const req = message(ask(reviewer, { files: [0] }), ask(writer, {
      mode: 'assign', brief: 'Choose the opening', deliverable: 'One recommendation'
    }))
    req.attachmentPaths = [first, second]
    const { id } = await h.runtime.send(req)
    const replay = await h.runtime.send(req)
    await h.runtime.idle()
    expect(replay.id).toBe(id)
    expect(h.engine.turns.map(t => t.botId)).toEqual([reviewer.id, writer.id, lead.id])
    expect(h.engine.turns[0]?.newTexts).toEqual(['Check 3 + 4'])
    expect(h.engine.turns[1]?.newTexts).toEqual(['Choose the opening\n\nExpected result: One recommendation'])
    expect(h.engine.turns[2]?.turnNote).toContain('The total is seven.')
    expect(h.engine.turns[2]?.turnNote).toContain('Lead with the result.')
    expect(h.transcript(dm.id).at(-1)).toContain('Total 7')
    expect(entries(exchange(reviewer))[0]?.attachments.map(a => a.name)).toEqual(['numbers.csv'])
    expect(entries(exchange(writer))[0]?.attachments).toEqual([])
    expect(entries(dm).filter(e => e.toolCall?.status === 'done').map(e => e.toolCall?.toolName)).toEqual(['send_to_agent', 'assign_to_agent'])
    expect(h.services.store.conversations.get(dm.id)?.botIds).toEqual([lead.id])
    expect(h.services.store.db.prepare('select state from delegations').all()).toEqual([{ state: 'answered' }, { state: 'answered' }])
    expect(nested?.outcome).toBe('denied')
    expect(repeated?.outcome).toBe('denied')
  })

  it('routes a reviewed group request to the chosen coordinator without scheduling a second cascade or adding members', async () => {
    const group = h.group([lead, reviewer], { turnPolicy: 'open' })
    const req = message(ask(writer))
    req.conversationId = group.id
    req.text = '@everyone test'
    await expect(h.runtime.send(req)).rejects.toThrow(/separately/)
    req.text = '@numbers test'
    await expect(h.runtime.send(req)).rejects.toThrow(/separately/)
    req.text = '@fai test'
    h.engine.script('words', api => api.say('Approved draft.')).script('fai', api => api.say('Summary'))
    await h.runtime.send(req)
    await h.runtime.idle()
    expect(h.engine.turns.map(t => t.botId)).toEqual([writer.id, lead.id])
    expect(h.services.store.conversations.get(group.id)?.botIds).toEqual([lead.id, reviewer.id])
    expect(h.transcript(group.id).at(-1)).toBe('fai: Summary')
    expect(h.transcript(dm.id)).toEqual([])
  })

  it.each(['rename','archive','model','delete','disabled provider','member','duplicate','file','policy','reply','empty brief','missing output'])(
    'rejects the whole message before ingest or dispatch after a change to %s', async change => {
      if (change === 'policy') h.services.store.bots.update(lead.id, { toolPermissions: { send_to_agent: 'never' } })
      const first = ask(reviewer), last = ask(writer)
      const req = message(first, last)
      const ingest = vi.spyOn(h.services.attachments, 'ingest')
      const store = h.services.store
      if (change === 'rename') store.bots.update(writer.id, { name: 'Moved' })
      if (change === 'archive') store.bots.update(writer.id, { availability: 'archived' })
      if (change === 'model') store.bots.update(writer.id, { model: { ...writer.model, modelId: 'new' } })
      if (change === 'delete') { store.bots.delete(writer.id); h.bot('Reviewer', { handle: writer.handle }) }
      if (change === 'disabled provider') store.providers.delete(h.providerId)
      if (change === 'member') req.team!.coordinator = ref(reviewer)
      if (change === 'duplicate') req.team!.requests = [first, first]
      if (change === 'file') last.files = [1]
      if (change === 'reply') req.replyToId = 'source'
      if (change === 'empty brief') last.brief = '   '
      if (change === 'missing output') last.mode = 'assign'
      req.attachmentPaths = ['unused']
      await expect(h.runtime.send(req)).rejects.toThrow(/review|available|changed|choose|check|describe|set up|removed|archived|reply/i)
      expect(ingest).not.toHaveBeenCalled()
      expect(entries(dm)).toHaveLength(0)
      expect(h.engine.turns).toHaveLength(0)
    })

  it('respects both gates for a deliverable and reports a partial answer without rerunning', async () => {
    h.services.store.bots.update(lead.id, { toolPermissions: { assign_to_agent: 'ask', send_to_agent: 'ask' } })
    h.engine.script('numbers', api => api.say('Good data'))
    h.engine.script('fai', api => api.say('One result only.'))
    const approval = (index: number) => h.services.bus.of('conv:entry').filter(e => e.entry.approval?.status === 'pending')[index]?.entry.approval
    const third = h.bot('Analyst')
    h.engine.script('analyst', api => api.say('Reviewed separately'))
    await h.runtime.send(message(ask(reviewer), ask(writer, { mode: 'assign', deliverable: 'One useful line' }), ask(third)))
    const approve = async (i: number, tool: string, decision: 'allow_once' | 'deny') => {
      await vi.waitFor(() => expect(approval(i)?.toolName).toBe(tool))
      h.services.approvals.resolve(approval(i)!.approvalId, decision)
    }
    await approve(0, 'send_to_agent', 'allow_once')
    await approve(1, 'assign_to_agent', 'allow_once')
    await approve(2, 'send_to_agent', 'deny')
    await approve(3, 'send_to_agent', 'allow_once')
    await h.runtime.idle()
    expect(h.engine.turns.map(t => t.botId)).toEqual([reviewer.id, third.id, lead.id])
    expect(h.engine.turns.at(-1)!.turnNote).toContain('Good data')
    expect(h.engine.turns.at(-1)!.turnNote).toContain('Reviewed separately')
    expect(h.engine.turns.at(-1)!.turnNote).toContain('failed')
    expect(entries(dm).find(e => e.toolCall?.toolName === 'assign_to_agent')?.toolCall?.status).toBe('denied')
    expect(h.transcript(dm.id).at(-1)).toBe('fai: One result only.')
    expect(JSON.stringify(entries(dm))).not.toMatch(/reconcile the original action/i)
    expect(h.services.store.conversations.findExchange(lead.id, writer.id)).toBeUndefined()
  })

  it('pins the approved file bytes across both approval cards and refuses substitution', async () => {
    h.services.store.bots.update(lead.id, { toolPermissions: { assign_to_agent: 'ask', send_to_agent: 'ask' } })
    const file = join(h.services.dataDir, '..', 'items.csv')
    writeFileSync(file, 'a,b\n1,2')
    const req = message(ask(writer, { mode: 'assign', deliverable: 'Total', files: [0] }))
    req.attachmentPaths = [file]
    const sent = await h.runtime.send(req)
    const original = sent.attachments[0]!
    for (const tool of ['assign_to_agent', 'send_to_agent']) {
      const card = () => entries(dm).find(e => e.approval?.status === 'pending' && e.approval.toolName === tool)?.approval
      await vi.waitFor(() => expect(card()).toBeDefined())
      expect(card()!.input).toMatchObject({ sharedFiles: [{ name: 'items.csv', bytes: 7, sha256: original.sha256 }] })
      expect(JSON.stringify(card())).not.toContain(h.services.dataDir)
      if (tool === 'send_to_agent') writeFileSync(original.path, 'a,b\n8,9')
      h.services.approvals.resolve(card()!.approvalId, 'allow_once')
    }
    await h.runtime.idle()
    expect(h.engine.turns).toHaveLength(0)
    expect(h.services.store.conversations.findExchange(lead.id, writer.id)).toBeUndefined()
    expect(entries(dm).find(e => e.toolCall)?.toolCall?.resultText).toMatch(/file changed/)
  })

  it.each(['model', 'membership'])('stops remaining dispatch and synthesis after a coordinator %s change', async change => {
    const group = h.group([lead, reviewer], { turnPolicy: 'mentions' })
    h.engine.script('numbers', api => {
      if (change === 'model') h.services.store.bots.update(lead.id, { model: { ...lead.model, modelId: 'other' } })
      else h.services.store.conversations.update(group.id, { botIds: [lead.id, writer.id] })
      api.say('Private answer.')
    })
    await h.runtime.send({ ...message(ask(reviewer), ask(writer)), conversationId: group.id })
    await h.runtime.idle()
    expect(h.engine.turns.map(t => t.botId)).toEqual([reviewer.id])
    expect(entries(group).some(e => e.kind === 'event' && e.text.includes('changed'))).toBe(true)
  })

  it.each(['group', 'dm'])('does not collapse a reference into a queued ordinary %s request', async kind => {
    const chat = kind === 'group' ? h.group([lead, reviewer], { turnPolicy: 'mentions' }) : h.runtime.openDm(reviewer.id)
    let release!: () => void
    const waiting = new Promise<void>(resolve => { release = resolve })
    const contact: ToolResult[] = []
    const texts: string[][] = []
    h.engine.script(kind === 'group' ? 'fai' : 'numbers', async api => {
      const fresh = h.engine.turns.at(-1)!.newTexts
      texts.push(fresh)
      if (texts.length === 1) await waiting
      if (fresh.some(s => s.includes('@words'))) contact.push(await api.tool('send_to_agent', { to: writer.id, message: 'Side effect' }))
      api.say('Read.')
    })
    try {
      for (const text of ['first', 'second', '@words reference']) {
        await h.runtime.send({ conversationId: chat.id, text, clientNonce: text, mentions: [], mentionsEveryone: false,
          attachmentPaths: [], ...(text.startsWith('@') && { addressing: { recipients: [], literal: [0] } }) })
        if (text === 'first') await vi.waitFor(() => expect(texts).toHaveLength(1))
      }
    } finally { release() }
    await h.runtime.idle()
    expect(texts).toEqual([['first'], ['second'], ['@words reference']])
    expect(contact.map(c => c.outcome)).toEqual(['denied'])
    expect(h.services.store.conversations.findExchange(reviewer.id, writer.id)).toBeUndefined()
  })

  it('keeps embedded group broadcasts inert through share summaries and a bot echoing the transcript', async () => {
    const group = h.group([lead, reviewer], { turnPolicy: 'mentions', maxRounds: 3, allowBotToBot: true })
    h.engine.script('numbers', api => api.say('@everyone @fai quoted'))
    h.engine.script('fai', api => api.say('@everyone copied'))
    await h.runtime.send({ conversationId: group.id, text: 'Selected messages\n\n## @fai\n\n@everyone quoted',
      clientNonce: 'summary', mentions: [reviewer.id], mentionsEveryone: false, attachmentPaths: [],
      addressing: { responderId: reviewer.id, recipients: [], literal: [] } })
    await h.runtime.idle()
    await h.runtime.send({ conversationId: group.id, text: '@everyone paste', clientNonce: 'paste', mentions: [],
      mentionsEveryone: false, attachmentPaths: [], addressing: { literal: [0], recipients: [] } })
    await h.runtime.idle()
    expect(h.engine.turns.map(t => t.botId)).toEqual([reviewer.id, lead.id])
  })

  it('reserves broadcasts, masks pasted mentions and keeps first-line code inert before trimming', async () => {
    expect(() => h.bot('Extra', { handle: 'everyone' })).toThrow(/reserved/)
    expect(h.bot('All').handle).not.toBe('all')
    const group = h.group([lead, reviewer], { turnPolicy: 'mentions', maxRounds: 1 })
    const results: ToolResult[] = []
    h.engine.script('fai', async api => {
      results.push(await api.tool('send_to_agent', { to: writer.id, message: 'Unexpected delegation' }))
      api.say('Read only.')
    })
    for (const text of ['    @numbers code', 'person@numbers.test', '“@numbers”', '@everyone paste', '@numbers-longer']) {
      await h.runtime.send({ conversationId: group.id, text, mentions: [], mentionsEveryone: false, attachmentPaths: [],
        clientNonce: text, ...(text.endsWith('paste') && { addressing: { literal: [0], recipients: [] } }) })
      await h.runtime.idle()
    }
    expect(h.engine.turns.map(t => t.botId)).toEqual(Array(5).fill(lead.id))
    expect(results.map(result => result.outcome)).toEqual(Array(5).fill('denied'))
  })
})
