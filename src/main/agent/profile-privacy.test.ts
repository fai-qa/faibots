import { MockLanguageModelV4 } from 'ai/test'
import { basename, dirname } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openStore } from '../store'
import { createHarness } from './testing/fakes'

describe('personal names and model requests', () => {
  it('preserves an older display name locally until its owner opts in for that name', () => {
    const store = openStore(':memory:', { homeDir: '/home/example' })
    try {
      // Older profiles have a name but no record of who chose it.
      store.db.prepare("update settings set data = json_set(json_remove(data, '$.shareNameWithModels'), '$.userName', ?)").run('Legacy')
      const { get, update } = store.settings
      expect(get()).toMatchObject({ userName: 'Legacy', shareNameWithModels: false })
      expect(() => update({ shareNameWithModels: true })).toThrow(/name/i)
      expect(() => update({ userName: 'Other', shareNameWithModels: true })).toThrow(/name/i)
      expect(get().userName).toBe('Legacy')
      expect(update({ userName: 'Legacy', shareNameWithModels: true }).shareNameWithModels).toBe(true)
      expect(update({ theme: 'dark' }).shareNameWithModels).toBe(true)
      expect(update({ userName: 'New name' }).shareNameWithModels).toBe(false)
      expect(() => update({ userName: 'New name', shareNameWithModels: 'true' as never })).toThrow(/name/i)
      update({ userName: 'New name', shareNameWithModels: true })
      expect(update({ userName: '' }).shareNameWithModels).toBe(false)
      expect(() => update({ userName: '', shareNameWithModels: true })).toThrow(/name/i)
    } finally {
      store.close()
    }
  })

  it('separates names and speaker labels from local tool paths across turns', async () => {
    const h = createHarness()
    try {
      const bot = h.bot('Author')
      const chat = h.runtime.openDm(bot.id)
      const settings = h.services.store.settings
      const name = 'Demo-Alif-582'
      const seen: { label: string, text: string, workspace: string }[] = []
      h.engine.script(bot.handle, ({ turn, say }) => {
        seen.push({ label: turn.nameOf({ kind: 'user' }), text: turn.system.stable + turn.system.volatile, workspace: turn.toolContext.workspaceDir })
        say('Done.')
      })
      settings.update({ userName: name })
      await h.send(chat.id, 'Check one.')
      settings.update({ userName: name, shareNameWithModels: true })
      await h.send(chat.id, 'Check two.')
      settings.update({ shareNameWithModels: false })
      await h.send(chat.id, 'Check three.')
      expect(seen.map(s => s.label)).toEqual(['User', name, 'User'])
      expect(seen.map(s => s.text.includes(name))).toEqual([false, true, false])
      expect(settings.get().userName).toBe(name)
      for (const { workspace, text } of seen) {
        expect(dirname(workspace)).toBe(settings.get().workspaceRoot)
        expect(basename(workspace)).toBeTruthy()
        expect(text).not.toContain(settings.get().workspaceRoot)
        expect(text).toContain('relative paths')
      }
    } finally {
      await h.runtime.shutdown()
      h.cleanup()
    }
  })

  it('does not send a personal name to the model choosing a group recipient', async () => {
    const router = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: 'text', text: '{"handles":["bob"]}' }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 1, text: 1, reasoning: undefined }
        },
        warnings: []
      })
    })
    const h = createHarness({ providers: { languageModel: () => () => router } })
    try {
      h.services.store.settings.update({ defaultModel: { providerId: h.providerId, modelId: 'route' }, userName: 'Alex', shareNameWithModels: true })
      const room = h.group([h.bot('Ada'), h.bot('Bob')], { turnPolicy: 'router', allowBotToBot: false })
      await h.send(room.id, 'Can someone check the totals?')
      expect(h.engine.turns.map(t => t.handle)).toEqual(['bob'])
      expect(h.engine.turns[0]!.system?.stable).toContain('Alex')
      const requests = JSON.stringify(router.doGenerateCalls)
      expect(requests).toContain('Can someone check the totals?')
      expect(requests).not.toContain('Alex')
    } finally {
      await h.runtime.shutdown()
      h.cleanup()
    }
  })
})
