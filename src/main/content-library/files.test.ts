import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Entry, ToolCallInfo } from '@shared/domain'
import { openStore, type PlatformStore } from '../store'
import { contentLibraryHandlers } from './files'
import { createHarness } from '../agent/testing/fakes'
import { fileTools } from '../tools/builtin/files'

describe('content library file snapshots', () => {
  let store: PlatformStore, chat: string, bot: string
  let handlers: ReturnType<typeof contentLibraryHandlers>
  beforeEach(() => {
    store = openStore(':memory:', { homeDir: '/home/fixture', userName: 'Test' })
    bot = store.bots.create({ name: 'First analyst', model: { providerId: '', modelId: '' } }).id
    chat = store.conversations.create({ kind: 'dm', title: 'Private conversation', botIds: [bot] }).id
    handlers = contentLibraryHandlers(store.db)
  })
  afterEach(() => store.close())
  function write(path: string, body = 'A,B\n1,2', tool: Partial<ToolCallInfo> = {}, entry: Partial<Entry> = {}) {
    return store.entries.append({ conversationId: chat, kind: 'tool-call', author: { kind: 'bot', botId: bot }, text: '', mentions: [],
      mentionsEveryone: false, attachments: [], isStreaming: false, toolCall: { callId: 'call', toolName: 'write_file', title: 'Writing',
        input: { path, content: body }, status: 'done', resultText: 'Wrote 2 lines (7 bytes) to C:/fixture/file.', ...tool }, ...entry })
  }
  it('previews the recorded redacted text and lists only confirmed supported writes, without bodies or directory names', () => {
    const sheet = write('C:\\private\\northgate.CSV')
    const note = write('../source/brief.md', 'Recorded [REDACTED] text.')
    write('unknown.xlsx')
    write('refused.csv', 'body', { status: 'denied' })
    write('failed.csv', 'body', { status: 'error' })
    write('incomplete.csv', 'body', { resultText: 'Waiting for approval.' })
    const result = handlers['library:files']({})
    expect(result.items.map(i => i.name).sort()).toEqual(['brief.md', 'northgate.CSV'])
    expect(JSON.stringify(result)).not.toMatch(/private|REDACTED|fixture\/file/i)
    expect(handlers['library:files']({ kind: 'sheet', query: 'FIRST analyst' }).items[0]?.id).toBe(sheet.id)
    expect(handlers['library:read-file']({ id: note.id }).body).toBe('Recorded [REDACTED] text.')
    expect(handlers['library:files']({query:'private'}).items).toEqual([])
  })
  it('excludes protected sources, hidden bots and exchanges from both list and open, then honors chat reset', () => {
    const page = write('report.md')
    const protectedPage = write('guarded.md','body',{}, { meta: { projectScoped: true } })
    const hidden = store.bots.create({ name: 'Hidden', hidden: true, model: { providerId: '', modelId: '' } })
    const privateChat = store.conversations.create({ kind: 'dm', title: 'Hidden', botIds: [hidden.id] })
    const hiddenPage = write('hidden.csv','body',{}, { conversationId: privateChat.id, author: { kind: 'bot', botId: hidden.id } })
    const exchange = store.conversations.create({ kind: 'exchange', title: 'Exchange', botIds: [bot, hidden.id] })
    const exchangePage = write('exchange.csv','body',{}, { conversationId: exchange.id })
    expect(handlers['library:files']({}).items.map(item => item.id)).toEqual([page.id])
    for (const id of [protectedPage.id, hiddenPage.id, exchangePage.id, 'missing']) expect(() => handlers['library:read-file']({id})).toThrow(/unavailable/)
    store.entries.clear(chat)
    expect(handlers['library:files']({}).items).toEqual([])
    expect(() => handlers['library:read-file']({id:page.id})).toThrow(/unavailable/)
  })
  it('enforces the 2 MiB snapshot limit in UTF-8 bytes, including multibyte text and embedded NULs', () => {
    const exact = 'د'.repeat(1024 * 1024)
    expect(Buffer.byteLength(exact)).toBe(2 * 1024 * 1024)
    const allowed = write('boundary.md', exact)
    expect(handlers['library:read-file']({ id: allowed.id }).body.length).toBe(exact.length)
    const oversized = write('oversized.md', '\0' + exact)
    expect(() => handlers['library:read-file']({ id: oversized.id })).toThrow(/too large/)
  })
  it('reads a host HTML snapshot as stored text and paginates equal-time records without repeats', () => {
    const html = write('ignored', '', { toolName: 'html_preview', htmlPreview: {
      name: 'handoff.html', sourcePath: 'unknown.html', html: '<h1>Handoff</h1>', sourceSha256: 'x', sha256: 'y', capturedAt: 1, redacted: false
    } })
    expect(handlers['library:read-file']({id:html.id})).toMatchObject({file:{kind:'html'},body:'<h1>Handoff</h1>'})
    for (let i=0;i<56;i++) write('comparison-' + i + '.csv')
    store.db.prepare('update entries set created_at = ?').run(100)
    const first = handlers['library:files']({ kind: 'sheet' })
    const last = handlers['library:files']({ kind: 'sheet', before:first.next })
    expect(first.items.length).toBe(50)
    expect(last.items.length).toBe(6)
    expect(last.next).toBeUndefined()
    expect(new Set([...first.items, ...last.items].map(r=>r.id)).size).toBe(56)
  })
  it('captures the actual built-in write_file result from a normal chat and retains both versions', async () => {
    const h = createHarness()
    try {
      for (const tool of fileTools({ homeDir: h.services.dataDir, skillDirsForBot: () => [] })) h.services.tools.register(tool)
      const specialist = h.bot('Dispatch')
      const conversation = h.runtime.openDm(specialist.id)
      let week = 1
      h.engine.script(specialist.handle, async api => {
        const result = await api.tool('write_file', { path: 'delivery.csv', content: 'Week,Deliveries\n' + week + ',40' })
        expect(result.isError).toBeFalsy()
        api.say('Saved the delivery sheet.')
      })
      await h.send(conversation.id, 'Save the first week.')
      week = 2
      await h.send(conversation.id, 'Update the sheet for week two.')
      const library = contentLibraryHandlers(h.services.store.db)
      const versions = library['library:files']({ kind: 'sheet' }).items
      expect(versions).toHaveLength(2)
      expect(versions.every(version => version.conversationId === conversation.id && version.name === 'delivery.csv')).toBe(true)
      expect(versions.map(version => library['library:read-file']({id:version.id}).body).sort()).toEqual(['Week,Deliveries\n1,40','Week,Deliveries\n2,40'])
    } finally { await h.runtime.shutdown(); h.cleanup() }
  })
})
