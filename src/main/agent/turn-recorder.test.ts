import { describe, expect, it } from 'vitest'
import type { Bot, Conversation, Entry } from '@shared/domain'
import { LiveStates } from './live-state'
import { TurnRecorder, type RecorderOptions } from './turn-recorder'

function setup(budget: { left: number } | undefined, options: Partial<RecorderOptions> = {}, redact = (s: string) => s) {
  let conversationAlive = true
  const entries: Entry[] = []
  const bus = { emit: () => undefined } as never
  const store = {
    entries: {
      get: (id: string) => entries.find(e => e.id === id),
      append: (e: Omit<Entry, 'id' | 'seq' | 'createdAt' | 'updatedAt'>) => {
        const stored = { ...e, id: `e${entries.length + 1}`, seq: entries.length + 1, createdAt: 0, updatedAt: 0 } as unknown as Entry
        entries.push(stored)
        return stored
      },
      update: (id: string, patch: Partial<Entry>) => {
        const i = entries.findIndex((e) => e.id === id)
        entries[i] = { ...entries[i], ...patch } as Entry
        return entries[i]
      }
    },
    conversations: { get: () => conversationAlive ? { id: 'c1' } : undefined }
  } as never
  const bot = { id: 'b1', name: 'Ann' } as Bot
  const conversation = { id: 'c1' } as Conversation
  let refusedCalls = 0
  const rec = new TurnRecorder(
    { store, bus, live: new LiveStates(bus), redact },
    {
      bot,
      conversation,
      members: [bot],
      ...options,
      ...(budget && {
        reservePost: () => budget.left-- > 0,
        onRefused: () => void refusedCalls++
      })
    }
  )
  return { rec, entries, refused: () => refusedCalls, removeConversation: () => { conversationAlive = false } }
}

it('retains the difference between an explicit zero and a missing provider report for analytics', () => {
  const { rec } = setup(undefined)
  expect(rec.usageTotals.usageCoverage).toBe('none')
  rec.addUsage({ inputTokens: 0, outputTokens: 0 })
  expect(rec.usageTotals.usageCoverage).toBe('complete')
  rec.addUsage(undefined)
  rec.addUsage({ inputTokens: 5, outputTokens: 1 })
  expect(rec.usageTotals).toMatchObject({ usageCoverage: 'incomplete', inputTokens: 5, outputTokens: 1 })
})

const messages = (entries: Entry[]) => entries.filter((e) => e.kind === 'message')

it('sums measured USD across steps and retains partial coverage after a missing receipt', () => {
  const { rec } = setup(undefined)
  expect(rec.usageTotals.reportedCostUsdTicks).toBeUndefined()
  rec.addUsage({ reportedCostUsdTicks: 0 })
  expect(rec.usageTotals).toMatchObject({ reportedCostUsdTicks: 0, partialCost: false })
  rec.addUsage(undefined)
  rec.addUsage({ reportedCostUsdTicks: 4 })
  rec.addUsage({ reportedCostUsdTicks: 6 })
  expect(rec.usageTotals).toMatchObject({ reportedCostUsdTicks: 10, partialCost: true })
})

describe('HTML snapshot publication', () => {
  const source = { name: 'index.html', sourcePath: 'index.html', html: '<p>fake-secret</p>', sourceSha256: 'source-hash' }
  it('keeps progress before a preview out of replies even when the snapshot is reused', () => {
    const { rec, entries } = setup(undefined)
    for (const text of ['Preparing', 'Checking again']) {
      rec.textDelta(text)
      expect(rec.htmlPreview(source)).toBe(true)
      expect(rec.finalReply).toBeUndefined()
    }
    expect(entries.filter(entry => entry.toolCall?.htmlPreview)).toHaveLength(1)
    rec.textDelta('Ready')
    rec.finish(false)
    expect(rec.finalReply?.text).toBe('Ready')
  })

  it('distinguishes a repeated native invocation from a replayed SDK event', () => {
    const { rec, entries } = setup(undefined)
    rec.toolStart('native', 'preview_html', 'Preview', {}, 'action')
    rec.textDelta('Refreshing the preview')
    rec.toolStart('native', 'preview_html', 'Preview', {}, 'action')
    expect(rec.finalReply).toBeUndefined()
    rec.toolStart('external', 'search', 'Searching', {})
    rec.textDelta('The full ')
    rec.toolStart('external', 'search', 'Searching', {})
    rec.textDelta('answer')
    rec.endText()
    expect(rec.finalReply?.text).toBe('The full answer')
    expect(entries.filter(entry => entry.toolCall)).toHaveLength(2)
  })

  it('redacts credentials in live labels and in the saved tool title', () => {
    const { rec, entries } = setup(undefined, {}, text => text.replaceAll('fixture-credential', '[redacted]'))
    rec.phase('tool', 'Looking up fixture-credential')
    rec.toolStart('lookup', 'shell', 'Looking up fixture-credential', {})
    expect(rec.currentPhase?.activity).toBe('Looking up [redacted]')
    expect(entries[0]?.toolCall?.title).toBe('Looking up [redacted]')
    expect(entries[0]?.text).toBe('Looking up [redacted]')
  })

  it('redacts persisted content and refuses held, aborted or deleted conversations', () => {
    const { rec, entries, removeConversation } = setup(undefined, {}, text => text.replaceAll('fake-secret', '[redacted]'))
    expect(rec.htmlPreview(source)).toBe(true)
    expect(entries[0]!.toolCall!.htmlPreview).toMatchObject({ html: '<p>[redacted]</p>', redacted: true })
    removeConversation()
    expect(rec.htmlPreview(source)).toBe(false)
    expect(entries).toHaveLength(1)
    const stop = new AbortController(); stop.abort()
    const cancelled = setup(undefined, { signal: stop.signal })
    expect(cancelled.rec.htmlPreview(source)).toBe(false)
    expect(cancelled.entries).toHaveLength(0)
    const held = setup(undefined, { selectedResultAvailable: () => true })
    expect(held.rec.htmlPreview(source)).toBe(false)
    expect(held.entries).toHaveLength(0)
  })
  it('stores host-scoped provenance independently of external engine tool IDs and deduplicates bytes', () => {
    const { rec, entries } = setup(undefined)
    const source = { name: 'index.html', sourcePath: 'index.html', html: '<p>one</p>', sourceSha256: 'source-hash' }
    expect(rec.htmlPreview(source)).toBe(true)
    expect(rec.htmlPreview(source)).toBe(true)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ conversationId: 'c1', author: { kind: 'bot', botId: 'b1' },
      toolCall: { toolName: 'html_preview', status: 'done', htmlPreview: { ...source, redacted: false } } })
    const stored = JSON.parse(JSON.stringify(entries[0]))
    rec.htmlPreview({ ...source, html: '<p>two</p>' })
    expect(entries).toHaveLength(2)
    expect(stored.toolCall.htmlPreview.html).toBe('<p>one</p>')
    expect(entries[1]!.toolCall!.htmlPreview!.sha256).not.toBe(stored.toolCall.htmlPreview.sha256)
  })
})

describe('TurnRecorder post budget', () => {
  it('reserves one post per message entry: text, tool, text, tool, text with budget 2', () => {
    const budget = { left: 2 }
    const { rec, entries, refused } = setup(budget)
    rec.textDelta('one')
    rec.toolStart('t1', 'search', 'Search', {})
    rec.toolEnd('t1', { content: [{ type: 'text', text: 'ok' }] }, false)
    rec.textDelta('two')
    rec.toolStart('t2', 'search', 'Search', {})
    rec.textDelta('three')
    rec.finish(false)
    expect(messages(entries).map((m) => m.text)).toEqual(['one', 'two'])
    expect(rec.posts).toHaveLength(2)
    expect(rec.budgetRefused).toBe(true)
    expect(refused()).toBe(1)
  })

  it('a single message takes a single reservation, however many deltas', () => {
    const budget = { left: 1 }
    const { rec, entries } = setup(budget)
    rec.textDelta('hel')
    rec.textDelta('lo')
    rec.finish(false)
    expect(messages(entries)).toHaveLength(1)
    expect(rec.budgetRefused).toBe(false)
    expect(budget.left).toBe(0)
  })

  it('a tools-only turn or blank text reserves nothing', () => {
    const budget = { left: 1 }
    const { rec, entries } = setup(budget)
    rec.textDelta('  \n')
    rec.toolStart('t1', 'search', 'Search', {})
    rec.textDelta(' ')
    rec.finish(false)
    expect(messages(entries)).toHaveLength(0)
    expect(budget.left).toBe(1)
  })

  it('members sharing one budget never exceed it', () => {
    const budget = { left: 2 }
    const turns = [setup(budget), setup(budget), setup(budget)]
    for (const t of turns) {
      t.rec.textDelta('a')
      t.rec.toolStart('x', 'search', 'Search', {})
      t.rec.textDelta('b')
      t.rec.finish(false)
    }
    expect(turns.reduce((n, t) => n + messages(t.entries).length, 0)).toBe(2)
  })

  it('without reservePost nothing is limited', () => {
    const { rec, entries } = setup(undefined)
    rec.textDelta('a')
    rec.toolStart('x', 'search', 'Search', {})
    rec.textDelta('b')
    rec.finish(false)
    expect(messages(entries)).toHaveLength(2)
  })
})
