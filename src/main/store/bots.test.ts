import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_GROUP_SETTINGS } from '@shared/domain'
import { createStore, type PlatformStore } from './index'

describe('bot availability', () => {
  let store: PlatformStore
  let dir: string
  const open = () => createStore({ dataDir: dir, homeDir: dir })
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'faibots-bot-availability-'))
    store = open()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    if (store.db.isOpen) store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('increments the bot revision on same-millisecond pause and resume', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const bot = store.bots.create({ name: 'Analyst' })
    const paused = store.bots.update(bot.id, { availability: 'paused' })
    const resumed = store.bots.update(bot.id, { availability: 'active' })
    expect(paused.updatedAt).toBe(bot.updatedAt + 1)
    expect(resumed.updatedAt).toBe(paused.updatedAt + 1)
    expect(store.bots.getByHandle(bot.handle)).toEqual(resumed)
  })

  it('leaves older bots active and carries each status by id across edits, restarts and deletion', () => {
    const reader = store.bots.create({ name: 'Reader', hidden: true, pinned: true })
    expect(reader).not.toHaveProperty('availability')
    expect(store.settings.get()).not.toHaveProperty('botAvailability')
    const other = store.bots.create({ name: 'Reader', availability: 'archived' })
    expect(other.availability).toBe('archived')
    expect(store.bots.update(reader.id, { availability: 'paused' }).availability).toBe('paused')
    const edited = store.bots.update(reader.id, { name: 'Editor', handle: 'editor', availability: undefined })
    expect(edited).toMatchObject({ id: reader.id, availability: 'paused', hidden: true, pinned: true })
    store.settings.update({ theme: 'dark' })
    store.close()
    store = open()
    expect(store.bots.get(reader.id)).toEqual(edited)
    expect(store.bots.getByHandle('@EDITOR')).toEqual(edited)
    expect(store.bots.list().find(bot => bot.id === reader.id)).toEqual(edited)
    expect(store.settings.get().botAvailability).toEqual({ [reader.id]: 'paused', [other.id]: 'archived' })

    store.bots.delete(other.id)
    expect(store.settings.get().botAvailability).toEqual({ [reader.id]: 'paused' })
    const replacement = store.bots.create({ name: 'Reader', handle: other.handle })
    expect(store.bots.getByHandle(other.handle)).toEqual(replacement)
    expect(replacement).not.toHaveProperty('availability')
    expect(store.bots.update(reader.id, { availability: 'active' })).not.toHaveProperty('availability')
    expect(store.bots.get(reader.id)).toMatchObject({ hidden: true, pinned: true })
    expect(store.settings.get()).not.toHaveProperty('botAvailability')
    expect(store.settings.get().theme).toBe('dark')
  })

  it('keeps conversations, history, routines and assignments through archive, restart and restore', () => {
    const main = store.bots.list()[0]!
    const bot = store.bots.create({ name: 'Analyst', hidden: true, skillIds: ['sk1'] })
    const group = store.conversations.create({ kind: 'group', title: 'Team', botIds: [main.id, bot.id], group: DEFAULT_GROUP_SETTINGS })
    const dm = store.conversations.create({ kind: 'dm', title: 'Review', botIds: [bot.id] })
    const exchange = store.conversations.create({ kind: 'exchange', title: '', botIds: [bot.id, main.id] })
    const entries = [dm, group, exchange].map(({ id }) => store.entries.append({
      conversationId: id, kind: 'message', text: 'Saved analysis', author: { kind: 'bot', botId: bot.id },
      mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false
    }))
    const routine = store.routines.insert({
      botId: bot.id, name: 'Review', prompt: 'Review the findings', schedule: { kind: 'manual' },
      enabled: true, webhookEnabled: false, createdBy: 'user', acceptance: { checks: [{ path: 'review.md', contains: 'Summary' }] }
    })
    const deleted = vi.fn()
    store.onBotDeleted(deleted)
    store.bots.update(bot.id, { availability: 'paused' })
    store.bots.update(bot.id, { availability: 'archived' })
    expect(deleted).not.toHaveBeenCalled()
    store.close()
    store = open()
    expect(store.bots.get(bot.id)).toMatchObject({ availability: 'archived', hidden: true, skillIds: ['sk1'] })
    expect(store.conversations.findDm(bot.id)?.id).toBe(dm.id)
    expect(store.conversations.get(group.id)?.botIds).toEqual(group.botIds)
    expect(store.conversations.findExchange(main.id, bot.id)?.id).toBe(exchange.id)
    for (const entry of entries) expect(store.entries.get(entry.id)).toEqual(entry)
    expect(store.routines.get(routine.id)).toEqual(routine)
    const restored = store.bots.update(bot.id, { availability: 'active' })
    expect(restored).toMatchObject({ hidden: true, skillIds: ['sk1'] })
    expect(restored).not.toHaveProperty('availability')
    for (const entry of entries) expect(store.entries.get(entry.id)).toEqual(entry)
    store.bots.update(bot.id, { availability: 'archived' })
    store.bots.delete(bot.id)
    expect(store.settings.get()).not.toHaveProperty('botAvailability')
    expect(store.conversations.findDm(bot.id)).toBeUndefined()
    expect(store.conversations.get(group.id)?.botIds).toEqual([main.id])
  })

  it('protects fai and rejects invalid create and update values without partial changes', () => {
    const main = store.bots.list()[0]!
    for (const availability of ['paused', 'archived'] as const) {
      expect(() => store.bots.update(main.id, { availability })).toThrow(/fai/)
    }
    const bot = store.bots.create({ name: 'Helper', availability: 'paused' })
    for (const invalid of ['disabled', null, false, 1]) {
      expect(() => store.bots.create({ name: 'Invalid', availability: invalid as never })).toThrow(/availability/i)
      expect(() => store.bots.update(bot.id, { availability: invalid as never, label: 'Changed' })).toThrow(/availability/i)
    }
    expect(store.bots.list()).toEqual([main, bot])
    expect(store.settings.get().botAvailability).toEqual({ [bot.id]: 'paused' })
  })

  it('reactivates an older inactive bot when startup promotes it to the permanent main bot', () => {
    const main = store.bots.list()[0]!
    store.db.prepare('update bots set is_primary = 0 where id = ?').run(main.id)
    store.bots.update(main.id, { availability: 'archived' })
    store.close()
    store = open()
    expect(store.bots.get(main.id)?.isPrimary).toBe(true)
    expect(store.bots.get(main.id)).not.toHaveProperty('availability')
    expect(store.settings.get()).not.toHaveProperty('botAvailability')
  })

  it('rolls back bot writes and deletion when the settings row cannot be updated', () => {
    const bot = store.bots.create({ name: 'Helper', availability: 'paused' })
    const dm = store.conversations.create({ kind: 'dm', title: 'History', botIds: [bot.id] })
    const deleted = vi.fn()
    store.onBotDeleted(deleted)
    store.db.exec("create trigger fail_settings before update on settings begin select raise(abort, 'write failed'); end")
    expect(() => store.bots.update(bot.id, { name: 'Revised', availability: 'archived' })).toThrow('write failed')
    expect(() => store.bots.create({ name: 'Another', availability: 'paused' })).toThrow('write failed')
    expect(() => store.bots.delete(bot.id)).toThrow('write failed')
    expect(deleted).not.toHaveBeenCalled()
    expect(store.bots.get(bot.id)).toEqual(bot)
    expect(store.bots.list()).toHaveLength(2)
    expect(store.conversations.findDm(bot.id)).toEqual(dm)
    expect(store.settings.get().botAvailability).toEqual({ [bot.id]: 'paused' })
  })
})
