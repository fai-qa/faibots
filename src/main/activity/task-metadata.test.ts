import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openStore, type PlatformStore } from '../store'
import { listActivity } from './activity'
import { taskMetadataHandlers } from './task-metadata'

describe('local activity metadata', () => {
  let dir: string, store: PlatformStore, handlers: ReturnType<typeof taskMetadataHandlers>
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'faibots-task-metadata-'))
    store = openStore(join(dir, 'fixture.db'), { homeDir: dir })
    handlers = taskMetadataHandlers(store.db)
  })
  afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  function fixture() {
    const bot = store.bots.create({ name: 'Fixture bot' }), other = store.bots.create({ name: 'Other fixture' })
    store.actions.claim({ id: 'fixture', botId: bot.id, conversationId: 'fixture-chat', toolName: 'fixture_tool', inputDigest: 'fixture-digest', capability: 'fixture' }, false)
    store.actions.claim({ id: 'other', botId: other.id, conversationId: 'other-chat', toolName: 'other_tool', inputDigest: 'other-digest', capability: 'fixture' }, false)
    return { key: 'action:fixture', botId: bot.id, otherId: other.id }
  }

  it('creates, renames, recolors, applies, removes and deletes tags with a working activity filter', () => {
    const { key, botId } = fixture()
    const tag = handlers['activity:save-tag']({ name: 'Follow up', color: 'blue' })
    expect(handlers['activity:tags'](undefined)).toEqual([tag])
    expect(handlers['activity:set-tags']({ key, botId, tagIds: [tag.id] }).tags).toEqual([tag])
    expect(listActivity(store.db, { tagId: tag.id }).records.map(r => r.key)).toEqual([key])
    const renamed = handlers['activity:save-tag']({ ...tag, name: 'Review', color: 'violet' })
    expect(handlers['activity:metadata']({ keys: [key], botId })[0]?.tags).toEqual([renamed])
    expect(() => handlers['activity:save-tag']({ name: 'review', color: 'red' })).toThrow(/already exists/)
    expect(handlers['activity:set-tags']({ key, botId, tagIds: [] }).tags).toEqual([])
    expect(listActivity(store.db, { tagId: tag.id }).records).toEqual([])
    handlers['activity:set-tags']({ key, botId, tagIds: [tag.id] })
    handlers['activity:delete-tag']({ id: tag.id })
    expect(handlers['activity:metadata']({ keys: [key], botId })[0]?.tags).toEqual([])
  })

  it('stores and edits manual PR references across reopen, and removes only the selected reference', () => {
    const { key, botId } = fixture()
    const tag = handlers['activity:save-tag']({ name: 'Release', color: 'green' })
    handlers['activity:set-tags']({ key, botId, tagIds: [tag.id] })
    const first = handlers['activity:save-pr']({ key, botId, reference: { url: 'https://example.com/repo/pull/7', title: 'Fixture change', number: 7, status: 'open' } })
    const pr = first.pullRequests[0]!
    const expected = handlers['activity:save-pr']({ key, botId, reference: { ...pr, title: 'Reviewed change', status: 'merged' } })
    store.close(); store = openStore(join(dir, 'fixture.db'), { homeDir: dir }); handlers = taskMetadataHandlers(store.db)
    expect(handlers['activity:metadata']({ keys: [key], botId })).toEqual([expected])
    expect(handlers['activity:delete-pr']({ key, botId, id: pr.id }).pullRequests).toEqual([])
    expect(handlers['activity:metadata']({ keys: [key], botId })[0]?.tags).toEqual([tag])
  })

  it('rejects wrong-bot, missing-record, unsafe-URL and cross-record edits without losing metadata', () => {
    const { key, botId, otherId } = fixture()
    const tag = handlers['activity:save-tag']({ name: 'Keep', color: 'orange' })
    const original = handlers['activity:set-tags']({ key, botId, tagIds: [tag.id] })
    expect(() => handlers['activity:set-tags']({ key, botId: otherId, tagIds: [] })).toThrow(/belong/)
    expect(() => handlers['activity:set-tags']({ key: 'action:missing', botId, tagIds: [] })).toThrow(/no longer/)
    expect(() => handlers['activity:set-tags']({ key, botId, tagIds: ['missing'] })).toThrow(/Tag no longer/)
    expect(handlers['activity:metadata']({ keys: [key], botId })).toEqual([original])
    for (const url of ['javascript:alert(1)', 'file:///tmp/fixture', 'http://example.com/pull/1', 'https://user:password@example.com/pull/1']) {
      expect(() => handlers['activity:save-pr']({ key, botId, reference: { url, title: '', status: 'unknown' } })).toThrow()
    }
    const saved = handlers['activity:save-pr']({ key, botId, reference: { url: 'https://example.com/pull/1', title: '', status: 'draft' } })
    expect(() => handlers['activity:save-pr']({ key, botId, reference: { url: 'https://example.com/pull/1', title: '', status: 'open' } })).toThrow(/already linked/)
    expect(() => handlers['activity:save-pr']({ key: 'action:other', botId: otherId, reference: { ...saved.pullRequests[0]!, title: 'Wrong record' } })).toThrow(/does not belong/)
    expect(handlers['activity:metadata']({ keys: [key], botId })[0]?.pullRequests[0]?.status).toBe('draft')
  })
})
