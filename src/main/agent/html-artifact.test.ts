import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createHarness } from './testing/fakes'
import { fileTools } from '../tools/builtin/files'
import { openStore } from '../store'

describe('HTML file to persistent conversation output', () => {
  it('keeps snapshots scoped, redacted and usable after source edits and database reopen', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'faibots-html-roundtrip-'))
    const h = createHarness({ diskProfile: dir })
    let conversationId = '', firstId = '', firstHash = ''
    try {
      for (const tool of fileTools({ homeDir: dir, skillDirsForBot: () => [] })) h.services.tools.register(tool)
      const bot = h.bot('Page maker'), other = h.bot('Other')
      const dm = h.runtime.openDm(bot.id), unrelated = h.runtime.openDm(other.id)
      conversationId = dm.id
      h.engine.script(bot.handle, async api => {
        await api.tool('write_file', { path: 'index.html', content: '<p>sk-secret-value</p>' })
        expect((await api.tool('preview_html', { path: 'index.html' })).isError).toBeUndefined()
        await api.tool('edit_file', { path: 'index.html', old_text: 'sk-secret-value', new_text: 'second version' })
        expect((await api.tool('preview_html', { path: 'index.html' })).isError).toBeUndefined()
      })
      await h.send(dm.id, 'Make a fictional page and revise it.')
      const cards = h.services.store.entries.page(dm.id, { limit: 100 }).entries.filter(e => e.toolCall?.htmlPreview)
      expect(cards).toHaveLength(2)
      expect(cards[0]!.toolCall!.htmlPreview).toMatchObject({ html: '<p>«secret:KEY»</p>', redacted: true, sourcePath: 'index.html' })
      expect(cards[1]!.toolCall!.htmlPreview!.html).toBe('<p>second version</p>')
      expect(cards[0]!.meta?.turnId).toBeTruthy()
      expect(h.services.store.entries.page(unrelated.id, { limit: 100 }).entries).toHaveLength(0)
      firstId = cards[0]!.id; firstHash = cards[0]!.toolCall!.htmlPreview!.sha256
      rmSync(join(dir, 'workspaces'), { recursive: true, force: true })
    } finally { await h.runtime.shutdown(); h.cleanup() }
    const reopened = openStore(join(dir, 'faibots.db'), { homeDir: dir })
    try {
      expect(reopened.entries.get(firstId)).toMatchObject({ conversationId,
        toolCall: { htmlPreview: { html: '<p>«secret:KEY»</p>', sha256: firstHash } } })
    } finally { reopened.close(); rmSync(dir, { recursive: true, force: true }) }
  })
})
