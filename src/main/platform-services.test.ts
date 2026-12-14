import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_GROUP_SETTINGS } from '@shared/domain'
import { createPlatformServices } from './platform-services'
import { fakeBus, fakeCipher } from './store/test-helpers'

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return { ...fs, rmSync: vi.fn(fs.rmSync) }
})

describe('createPlatformServices', () => {
  let dir: string
  let services: ReturnType<typeof createPlatformServices>
  let bus: ReturnType<typeof fakeBus>

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'faibots-platform-'))
    bus = fakeBus()
    services = createPlatformServices({ dataDir: join(dir, 'data'), bus, cipher: fakeCipher, homeDir: join(dir, 'home') })
  })
  afterEach(async () => {
    await services.mcp.shutdown()
    await services.bridge.shutdown()
    services.store.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('registers the built-in, question, memory and skill tools', async () => {
    const names = (await services.tools.info()).map((t) => t.name)
    expect(names).toEqual([
      'ask_user',
      'shell', 'read_file', 'list_dir', 'write_file', 'edit_file', 'preview_html', 'web_fetch',
      'update_memory', 'recall_memory', 'skill', 'update_skill'
    ])
    const defaults = Object.fromEntries((await services.tools.info()).map((t) => [t.name, t.defaultPermission]))
    expect(defaults).toMatchObject({ ask_user: 'always', shell: 'ask', preview_html: 'ask', web_fetch: 'always', update_memory: 'always', skill: 'always' })
    const free = (await services.tools.info()).filter((t) => t.autoAllowedInWorkspace).map((t) => t.name)
    expect(free).toEqual(['read_file', 'list_dir', 'write_file', 'edit_file', 'preview_html'])
    expect(existsSync(join(dir, 'data', 'faibots.db'))).toBe(true)
  })

  it('a bot\'s memory tool call flows through the registry into its own memory', async () => {
    const bot = services.store.bots.create({ name: 'Keeper' })
    const conversation = services.store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    const ctx = {
      bot, conversation, turnId: 't', callId: 'c', signal: new AbortController().signal, chain: [], inGroup: false,
      workspaceDir: join(dir, 'ws')
    }
    const result = await services.tools.execute('update_memory', { action: 'write', tier: 'log', content: 'Launch is in May' }, ctx)
    expect(result.isError).toBeUndefined()
    expect(services.memory.promptBlock(bot.id)).toContain('Launch is in May')
  })

  it('finishes removing the bot and reports a locked private file without exposing it', () => {
    const bot = services.store.bots.create({ name: 'Retired' })
    const keep = services.store.bots.create({ name: 'Keep' })
    const dm = services.store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    const group = services.store.conversations.create({ kind: 'group', title: 'G', botIds: [bot.id, keep.id], group: DEFAULT_GROUP_SETTINGS })
    const skill = services.skills.save({ name: 'private-report', description: 'd', body: 'b', ownerBotId: bot.id })
    services.secrets.set({ botId: bot.id, name: 'CLEANUP', description: '', value: 'fictional-cleanup' })
    const containsSecret = () => readFileSync(join(dir, 'data', 'secrets.json'), 'utf8').includes(fakeCipher.encrypt('fictional-cleanup').toString('base64'))
    expect(containsSecret()).toBe(true)
    vi.mocked(rmSync).mockImplementationOnce(() => { throw new Error('Locked folder') })
    services.store.bots.delete(bot.id)
    expect(existsSync(skill.dir)).toBe(true)
    expect(services.skills.list()).toEqual([])
    expect(() => services.skills.get(skill.id)).toThrow(/not found/i)
    expect(services.skills.rescan()).toEqual([])
    expect(services.store.bots.get(bot.id)).toBeUndefined()
    expect(containsSecret()).toBe(false)
    expect(bus.of('skills:changed')).toContainEqual(expect.objectContaining({ cleanupFailed: true }))
    expect(bus.of('conv:deleted')).toEqual([{ conversationId: dm.id }])
    expect(bus.of('conv:changed')).toContainEqual({ conversation: services.store.conversations.get(group.id) })
  })

  it('still removes the conversation from view if the encrypted store becomes unavailable', () => {
    const bot = services.store.bots.create({ name: 'Retired' })
    const dm = services.store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    vi.spyOn(services.secrets as typeof services.secrets & { prune(): void }, 'prune').mockImplementationOnce(() => { throw new Error('Locked vault') })
    services.store.bots.delete(bot.id)
    expect(bus.of('skills:changed')).toContainEqual(expect.objectContaining({ cleanupFailed: true }))
    expect(bus.of('conv:deleted')).toEqual([{ conversationId: dm.id }])
  })

  it('deleting a bot removes its private skills and secret values and tells the UI', () => {
    const bot = services.store.bots.create({ name: 'Temp' })
    const keep = services.store.bots.create({ name: 'Keep' })
    const dm = services.store.conversations.create({ kind: 'dm', title: '', botIds: [bot.id] })
    const group = services.store.conversations.create({ kind: 'group', title: 'G', botIds: [bot.id, keep.id], group: DEFAULT_GROUP_SETTINGS })
    const skill = services.skills.save({ name: 'temp-skill', description: 'd', body: 'b', ownerBotId: bot.id })
    services.secrets.set({ botId: bot.id, name: 'TEMP_TOKEN', description: '', value: 'temp-secret-value' })
    const encoded = fakeCipher.encrypt('temp-secret-value').toString('base64')
    expect(readFileSync(join(dir, 'data', 'secrets.json'), 'utf8')).toContain(encoded)

    services.store.bots.delete(bot.id)

    expect(existsSync(skill.dir)).toBe(false)
    expect(readFileSync(join(dir, 'data', 'secrets.json'), 'utf8')).not.toContain(encoded)
    expect(bus.of('conv:deleted')).toEqual([{ conversationId: dm.id }])
    expect(bus.of('conv:changed').map((e) => e.conversation.botIds)).toEqual([[keep.id]])
    expect(services.store.conversations.get(group.id)!.botIds).toEqual([keep.id])
  })

  it('wires an unavailable-encryption flag into the vault: new secrets refused, existing reads kept', () => {
    const locked = createPlatformServices({
      dataDir: join(dir, 'locked'),
      bus: fakeBus(),
      cipher: fakeCipher,
      homeDir: join(dir, 'home'),
      canStoreSecrets: () => false
    })
    const bot = locked.store.bots.create({ name: 'R' })
    expect(() => locked.secrets.set({ botId: bot.id, name: 'TOKEN', description: '', value: 'v' })).toThrow(/OS encryption is not available/)
    expect(locked.secrets.list(bot.id)).toEqual([]) // nothing silently stored
    locked.store.close()
  })
})
