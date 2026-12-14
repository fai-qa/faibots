import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginManifest } from '@shared/plugins'
import { createMcpHost, type PlatformMcpHost } from '../mcp/host'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { createSkillService } from '../skills/skills'
import { createPluginService, type PluginService } from './service'
import { parsePluginManifest, PLUGIN_CATALOG } from './manifest'

const bundle = (patch: Partial<PluginManifest> = {}): PluginManifest => ({
  schemaVersion: 1, id: 'local-review', version: '1.0.0', name: 'Local review', description: 'Selected local notes.',
  connectors: [{ name: 'notes', transport: 'stdio', command: 'node', args: ['notes-mcp.mjs'] }],
  skills: [{ name: 'review', description: 'Review selected notes.', body: 'Read the selected notes and list open questions.' }], ...patch
})

describe('local plugin manifests', () => {
  it('accepts the independent bundled catalog', () => {
    for (const entry of PLUGIN_CATALOG) expect(parsePluginManifest(JSON.stringify(entry.manifest))).toEqual(entry.manifest)
  })
  it.each([
    'not json', JSON.stringify(bundle({ id: '../outside' })), JSON.stringify({ ...bundle(), permissions: { '*': 'always' } }),
    JSON.stringify(bundle({ version: '1' })), JSON.stringify(bundle({ connectors: [], skills: [] })),
    JSON.stringify({ ...bundle(), hooks: { install: 'run' } }),
    JSON.stringify(bundle({ connectors: [{ name: 'bad', transport: 'stdio', command: '../bin/run' }] })),
    JSON.stringify(bundle({ connectors: [{ name: 'bad', transport: 'stdio', command: 'node', args: ['../../secret'] }] })),
    JSON.stringify(bundle({ connectors: [{ name: 'bad', transport: 'stdio', command: 'node', args: ['C:\\secret'] }] })),
    JSON.stringify(bundle({ connectors: [{ name: 'bad', transport: 'http', url: 'https://user:secret@example.com/mcp' }] })),
    JSON.stringify(bundle({ connectors: [{ name: 'bad', transport: 'http', url: 'https://example.com/mcp?token=secret' }] })),
    JSON.stringify(bundle({ skills: [{ name: 'same', description: 'a', body: 'a' }, { name: 'same', description: 'b', body: 'b' }] }))
  ])('rejects malformed or unsafe manifests: %s', (input) => expect(() => parsePluginManifest(input)).toThrow())
})

describe('local plugin lifecycle', () => {
  let dir: string, store: PlatformStore, mcp: PlatformMcpHost, plugins: PluginService
  let skills: ReturnType<typeof createSkillService>
  const connect = vi.fn(async () => { throw new Error('Network/process start is forbidden in this test') })
  const setup = () => {
    store = openStore(join(dir, 'test.db'), { homeDir: dir })
    const bus = fakeBus()
    skills = createSkillService({ dataDir: dir, homeDir: join(dir, 'home'), store, bus })
    mcp = createMcpHost({ db: store.db, store, bus, homeDir: dir, connector: connect })
    plugins = createPluginService({ dataDir: dir, db: store.db, store, skills, mcp, bus })
  }
  const install = (manifest = bundle()) => plugins.apply(plugins.preview(JSON.stringify(manifest)).token)
  const skillFile = () => join(dir, 'skills/plugin-local-review-review/SKILL.md')
  beforeEach(() => { connect.mockClear(); dir = mkdtempSync(join(tmpdir(), 'faibots-plugin-')); setup() })
  afterEach(async () => { await mcp.shutdown(); store.close(); rmSync(dir, { recursive: true, force: true }) })

  it('previews without writes, installs disabled, persists ownership across restart and activates only explicitly', async () => {
    const originalSettings = store.settings.get()
    const preview = plugins.preview(JSON.stringify(bundle()))
    expect(plugins.list()).toEqual([]); expect(mcp.list()).toEqual([]); expect(existsSync(skillFile())).toBe(false)
    plugins.apply(preview.token)
    expect(mcp.list()[0]!.server.enabled).toBe(false)
    expect(skills.list()).toHaveLength(1)
    expect(store.settings.get()).toEqual(originalSettings)
    await mcp.shutdown(); store.close(); setup()
    expect(plugins.list()[0]!.resources.every((r) => r.state === 'unchanged')).toBe(true)
    plugins.apply(plugins.previewAction('local-review', 'activate').token)
    expect(mcp.list()[0]!.server.enabled).toBe(true)
    expect(plugins.list()[0]!.active).toBe(true)
    plugins.apply(plugins.previewAction('local-review', 'deactivate').token)
    expect(mcp.list()[0]!.server.enabled).toBe(false)
    expect(connect).not.toHaveBeenCalled()
  })

  it('returns only stable connection references even when a removed server name is reused', () => {
    install(bundle({ connectors: [
      { name: 'one', transport: 'http', url: 'https://one.example.invalid/mcp' },
      { name: 'two', transport: 'http', url: 'https://two.example.invalid/mcp' }
    ] }))
    const owned = () => plugins.list()[0]!.resources.filter(item => item.kind === 'connector')
    const first = mcp.list().find(item => item.server.name === 'local-review-one')!.server
    const second = mcp.list().find(item => item.server.name === 'local-review-two')!.server
    expect(owned()).toEqual([
      { kind: 'connector', name: first.name, state: 'unchanged', serverId: first.id },
      { kind: 'connector', name: second.name, state: 'unchanged', serverId: second.id }
    ])
    mcp.delete(first.id)
    const replacement = mcp.save({ name: first.name, transport: 'http', url: 'https://other.example.invalid/mcp',
      enabled: false, disabledTools: [], customInstructions: '' })
    expect(replacement.id).not.toBe(first.id)
    expect(owned()[0]).toMatchObject({ serverId: first.id, state: 'missing' })
    expect(connect).not.toHaveBeenCalled()
  })

  it('keeps discovery passive, listing only metadata and the owner of each inactive connection', () => {
    install()
    const server = mcp.list()[0]!.server
    expect(plugins.pendingActivation().get(server.id)).toEqual({ id: 'local-review', name: 'Local review' })
    expect(plugins.directory()).toEqual([{
      id: 'local-review', name: 'Local review', description: bundle().description, version: '1.0.0', active: false,
      resources: expect.arrayContaining([
        { kind: 'connector', name: server.name, serverId: server.id },
        { kind: 'skill', name: 'plugin-local-review-review' }
      ])
    }])
    expect(JSON.stringify(plugins.directory())).not.toMatch(/node|notes-mcp|list open questions/i)
    plugins.apply(plugins.previewAction('local-review', 'activate').token)
    expect(plugins.pendingActivation().size).toBe(0)
    plugins.apply(plugins.previewAction('local-review', 'deactivate').token)
    expect(plugins.pendingActivation().has(server.id)).toBe(true)
    plugins.apply(plugins.previewAction('local-review', 'remove').token)
    expect(plugins.directory()).toEqual([])
    expect(plugins.pendingActivation().size).toBe(0)
    expect(connect).not.toHaveBeenCalled()
  })

  it('binds activation to actual, current grants including inactive bots and explicit connections', () => {
    install()
    const { id, name } = mcp.list()[0]!.server
    const all = store.bots.create({ name: 'Team', mcpServerIds: 'all' })
    const chosen = store.bots.create({ name: 'Team', mcpServerIds: [id], availability: 'paused' })
    const other = store.bots.create({ name: 'Other', mcpServerIds: [] })
    const preview = plugins.previewAction('local-review', 'activate')
    expect(preview.grants).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: all.id, all: true, connectors: [{ id, name }] }),
      expect.objectContaining({ id: chosen.id, all: false, inactive: 'paused', connectors: [{ id, name }] })
    ]))
    expect(preview.grants?.some(b => b.id === other.id)).toBe(false)
    store.bots.update(other.id, { mcpServerIds: 'all' })
    // Changing a returned preview cannot rewrite the review kept by the host.
    preview.grants = plugins.previewAction('local-review', 'activate').grants
    expect(() => plugins.apply(preview.token)).toThrow(/Bot access changed/)
    const current = plugins.previewAction('local-review', 'activate')
    store.bots.update(all.id, { mcpServerIds: [id] })
    expect(() => plugins.apply(current.token)).toThrow(/Bot access changed/)
    expect(mcp.list()[0]!.server.enabled).toBe(false)
    plugins.apply(plugins.previewAction('local-review', 'activate').token)
    expect(mcp.list()[0]!.server.enabled).toBe(true)
    expect(connect).not.toHaveBeenCalled()
  })

  it('updates owned resources with stable connector identity, disables them, rejects downgrades and escalations', () => {
    install()
    const connectorId = mcp.list()[0]!.server.id
    plugins.apply(plugins.previewAction('local-review', 'activate').token)
    const next = bundle({ version: '1.1.0', skills: [{ name: 'review', description: 'New review', body: 'New instructions' }] })
    install(next)
    expect(mcp.list()[0]!.server.id).toBe(connectorId)
    expect(mcp.list()[0]!.server.enabled).toBe(false)
    expect(readFileSync(skillFile(), 'utf8')).toContain('New instructions')
    for (const bad of [bundle(), next,
      bundle({ version: '2.0.0', connectors: [{ name: 'notes', transport: 'stdio', command: 'node', args: ['different-server.mjs'] }] }),
      bundle({ version: '2.0.0', connectors: [{ name: 'remote', transport: 'http', url: 'https://example.invalid/mcp' }] })]) {
      const preview = plugins.preview(JSON.stringify(bad))
      expect(preview.conflicts.length).toBeGreaterThan(0)
      expect(() => plugins.apply(preview.token)).toThrow('blocked')
    }
  })

  it('reviews and keeps local tool and instruction choices across activation without claiming them on removal', () => {
    install()
    const server = mcp.list()[0]!.server
    const overrides = { disabledTools: ['write'], customInstructions: 'Read the chosen page.' }
    mcp.save({ ...server, ...overrides })
    const first = plugins.previewAction('local-review', 'activate')
    expect(first.conflicts).toEqual([])
    expect(first.warnings.join(' ')).toContain('write')
    expect(first.warnings.join(' ')).toContain(overrides.customInstructions)
    mcp.save({ ...server, ...overrides, enabled: true }) // switched on separately by an earlier release
    expect(() => plugins.apply(first.token)).toThrow(/changed after the preview/)
    const legacy = plugins.previewAction('local-review', 'activate')
    expect(legacy.warnings.join(' ')).toContain('already on')
    plugins.apply(legacy.token)
    expect(mcp.list()[0]!.server).toMatchObject({ ...overrides, enabled: true })
    plugins.apply(plugins.previewAction('local-review', 'deactivate').token)
    expect(mcp.list()[0]!.server).toMatchObject({ ...overrides, enabled: false })
    plugins.apply(plugins.previewAction('local-review', 'remove').token)
    expect(mcp.list()[0]!.server).toMatchObject({ ...overrides, enabled: false })
    expect(connect).not.toHaveBeenCalled()
  })

  it('can always turn off edited connectors, never enabling an altered command under the old review', () => {
    install()
    plugins.apply(plugins.previewAction('local-review', 'activate').token)
    const original = mcp.list()[0]!.server
    mcp.save({ ...original, args: ['different.mjs'] })
    const remove = plugins.previewAction('local-review', 'remove')
    expect(remove.warnings.join(' ')).toContain('stay enabled')
    plugins.apply(plugins.previewAction('local-review', 'deactivate').token)
    expect(mcp.list()[0]!.server).toMatchObject({ args: ['different.mjs'], enabled: false })
    const preview = plugins.previewAction('local-review', 'activate')
    expect(() => plugins.apply(preview.token)).toThrow(/different connection settings/)
    mcp.save({ ...original, enabled: false })
    plugins.apply(plugins.previewAction('local-review', 'activate').token)
    expect(mcp.list()[0]!.server).toMatchObject({ args: original.args, enabled: true })
    expect(connect).not.toHaveBeenCalled()
  })

  it('removes only unchanged owned resources and preserves unrelated settings, connectors and skills', () => {
    const unrelated = mcp.save({ name: 'personal', transport: 'stdio', command: 'existing', enabled: false, disabledTools: [], customInstructions: 'keep' })
    install()
    writeFileSync(skillFile(), 'My revised instructions')
    const server = mcp.list().find((row) => row.server.id !== unrelated.id)!.server
    mcp.save({ ...server, disabledTools: ['write'], customInstructions: 'My choices' })
    const preview = plugins.previewAction('local-review', 'remove')
    expect(preview.resources.every((r) => r.change === 'preserve')).toBe(true)
    const result = plugins.apply(preview.token)
    expect(result.preserved).toHaveLength(2)
    expect(readFileSync(skillFile(), 'utf8')).toBe('My revised instructions')
    expect(mcp.list()).toHaveLength(2)
    expect(plugins.list()).toEqual([])
  })

  it('rejects a changed endpoint path during update even on the same origin', () => {
    install(bundle({ connectors: [{ name: 'notes', transport: 'http', url: 'https://example.invalid/read' }] }))
    const preview = plugins.preview(JSON.stringify(bundle({ version: '2.0.0', connectors: [{ name: 'notes', transport: 'http', url: 'https://example.invalid/admin' }] })))
    expect(preview.conflicts.join(' ')).toContain('adds a command, network destination or capability')
    expect(() => plugins.apply(preview.token)).toThrow('blocked')
    expect(mcp.list()[0]!.server.url).toBe('https://example.invalid/read')
  })

  it('removes unchanged resources without removing unrelated files', () => {
    install()
    const skillId = skills.list()[0]!.id
    const bot = store.bots.create({ name: 'Test reviewer' })
    store.bots.update(bot.id, { skillIds: [skillId] })
    mkdirSync(join(dir, 'skills', 'personal')); writeFileSync(join(dir, 'skills', 'personal', 'notes.txt'), 'keep')
    plugins.apply(plugins.previewAction('local-review', 'remove').token)
    expect(existsSync(skillFile())).toBe(false); expect(mcp.list()).toEqual([])
    expect(store.bots.get(bot.id)!.skillIds).toEqual([])
    expect(readFileSync(join(dir, 'skills', 'personal', 'notes.txt'), 'utf8')).toBe('keep')
  })

  it('treats added skill resources as drift and blocks updates without overwriting them', () => {
    install(); writeFileSync(join(dir, 'skills/plugin-local-review-review/personal.txt'), 'keep')
    const preview = plugins.preview(JSON.stringify(bundle({ version: '2.0.0' })))
    expect(preview.conflicts).toContain('skill plugin-local-review-review is changed; it will be preserved.')
    expect(() => plugins.apply(preview.token)).toThrow('blocked')
    plugins.apply(plugins.previewAction('local-review', 'remove').token)
    expect(existsSync(skillFile())).toBe(true)
  })

  it('rejects resource collisions and stale or reused preview tokens', () => {
    const preview = plugins.preview(JSON.stringify(bundle()))
    mcp.save({ name: 'local-review-notes', transport: 'stdio', command: 'existing', enabled: false, disabledTools: [], customInstructions: '' })
    expect(() => plugins.apply(preview.token)).toThrow('changed after')
    const conflict = plugins.preview(JSON.stringify(bundle()))
    expect(conflict.conflicts.join(' ')).toContain('not owned')
    expect(() => plugins.apply(conflict.token)).toThrow('blocked')
    expect(() => plugins.apply(conflict.token)).toThrow('expired')
  })

  it('rejects symlinked destination folders', () => {
    const outside = join(dir, 'outside'); mkdirSync(outside); mkdirSync(join(dir, 'skills'))
    symlinkSync(outside, join(dir, 'skills/plugin-local-review-review'), 'junction')
    const preview = plugins.preview(JSON.stringify(bundle()))
    expect(preview.conflicts.join(' ')).toMatch(/links|junctions/)
    expect(() => plugins.apply(preview.token)).toThrow('blocked')
    expect(existsSync(join(outside, 'SKILL.md'))).toBe(false)
  })

  it('rolls back files and SQLite resources on a partial apply failure', () => {
    const actualSave = mcp.save
    let count = 0
    mcp.save = (input) => { const result = actualSave(input); if (++count === 2) throw new Error('Injected write failure'); return result }
    const manifest = bundle({ connectors: [{ name: 'one', transport: 'stdio', command: 'node' }, { name: 'two', transport: 'stdio', command: 'node' }] })
    expect(() => install(manifest)).toThrow('rolled back')
    expect(mcp.list()).toEqual([]); expect(plugins.list()).toEqual([]); expect(existsSync(skillFile())).toBe(false)
    expect(store.db.prepare('select * from plugin_file_journal').all()).toEqual([])
  })

  it('recovers file changes after restart when an interrupted SQLite transaction rolled back', async () => {
    install()
    const before = readFileSync(skillFile(), 'utf8'), after = 'Interrupted new contents'
    store.db.prepare('insert into plugin_file_journal(id,data) values (?,?)').run('crashed', JSON.stringify([{ path: 'skills/plugin-local-review-review/SKILL.md', before, after, directoryExisted: true }]))
    writeFileSync(skillFile(), after)
    expect(() => plugins.directory()).toThrow(/recovery/i)
    expect(readFileSync(skillFile(), 'utf8')).toBe(after)
    expect(store.db.prepare('select id from plugin_file_journal').all()).toHaveLength(1)
    await mcp.shutdown(); store.close(); setup()
    expect(readFileSync(skillFile(), 'utf8')).toBe(before)
    expect(plugins.list()[0]!.version).toBe('1.0.0')
    expect(store.db.prepare('select * from plugin_file_journal').all()).toEqual([])
  })

  it('refuses to overwrite a user edit encountered during crash recovery', () => {
    install()
    const before = readFileSync(skillFile(), 'utf8')
    store.db.prepare('insert into plugin_file_journal(id,data) values (?,?)').run('crashed', JSON.stringify([{ path: 'skills/plugin-local-review-review/SKILL.md', before, after: 'Interrupted', directoryExisted: true }]))
    writeFileSync(skillFile(), 'Later user edit')
    expect(() => plugins.list()).toThrow('preserved a changed file')
    expect(readFileSync(skillFile(), 'utf8')).toBe('Later user edit')
    expect(store.db.prepare('select * from plugin_file_journal').all()).toHaveLength(1)
  })

  it('cleans journal-owned partial temporary files when recovering before an atomic rename', async () => {
    const path = 'skills/plugin-local-review-review/SKILL.md'
    const temporary = 'crashed-file'
    mkdirSync(join(dir, 'skills/plugin-local-review-review'), { recursive: true })
    writeFileSync(`${skillFile()}.plugin-write-${temporary}`, 'Partial temp content')
    store.db.prepare('insert into plugin_file_journal(id,data) values (?,?)').run('crashed', JSON.stringify([{ path, before: null, after: 'Complete file', directoryExisted: false, temporary }]))
    await mcp.shutdown(); store.close(); setup()
    expect(existsSync(skillFile())).toBe(false)
    expect(existsSync(`${skillFile()}.plugin-write-${temporary}`)).toBe(false)
    expect(skills.list()).toEqual([])
    expect(plugins.list()).toEqual([])
  })
})
