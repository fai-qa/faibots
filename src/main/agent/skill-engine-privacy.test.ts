import { join } from 'node:path'
import type { Options, query as claudeQuery } from '@anthropic-ai/claude-agent-sdk'
import type { ThreadEvent } from '@openai/codex-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSkillService } from '../skills/skills'
import { skillTools } from '../tools/builtin/memory-skills'
import { createClaudeCodeEngine } from './claude-code-engine'
import { createCodexEngine, type ThreadLike } from './codex-engine'
import { recipientRevision } from './collab-tools'
import { createNativeEngine } from './native-engine'
import { prepareSkill } from './selected-skills'
import { createHarness, type Harness } from './testing/fakes'
import { say, ScriptedAdapter } from './testing/scripted-adapter'

// Exercise the real orchestrator and engines without inspecting local CLI installations.
vi.mock('../providers/external', () => ({
  findCodexBinary: () => undefined, codexEnv: () => ({}), withPathDirs: () => ({}),
  claudeCodeEnv: () => ({}), claudeCodePathOption: () => ({})
}))

describe.each(['native', 'claude-code', 'codex'] as const)('%s selected skill privacy', kind => {
  let h: Harness
  afterEach(async () => { await h.runtime.shutdown(); h.cleanup() })

  function setup(beforeDispatch: () => Promise<void> = async () => {}) {
    const requests: { prompt: string; resume?: string; persist?: boolean }[] = []
    const capture = (prompt: string, resume?: string, persist?: boolean) => {
      const n = requests.push({ prompt, resume, persist })
      return { id: resume ?? 'session-' + n, text: 'Visible answer ' + n }
    }
    const query = (({ prompt, options }: { prompt: string; options: Options }) => {
      const { id, text } = capture(prompt, options.resume, options.persistSession)
      return Object.assign((async function* () {
        yield { type: 'system', subtype: 'init', session_id: id }
        yield { type: 'assistant', message: { id, content: [{ type: 'text', text }] } }
        yield { type: 'result', subtype: 'success', session_id: id, usage: { input_tokens: 1, output_tokens: 1 } }
      })(), { close() {} })
    }) as unknown as typeof claudeQuery
    const thread = (resume?: string): ThreadLike => ({
      async runStreamed(input) {
        const { id, text } = capture(JSON.stringify(input), resume)
        return { events: (async function* (): AsyncGenerator<ThreadEvent> {
          yield { type: 'thread.started', thread_id: id }
          yield { type: 'turn.started' }
          yield { type: 'item.completed', item: { id, type: 'agent_message', text } }
          yield { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1, cached_input_tokens: 0,
            cache_write_input_tokens: 0, reasoning_output_tokens: 0 } }
        })() }
      }
    })
    const adapter = new ScriptedAdapter()
    for (let i = 0; i < 4; i++) adapter.push((events, signal) =>
      say(capture(JSON.stringify(adapter.specs.at(-1))).text)(events, signal))
    h = createHarness({ engines: (services, providers) => {
      const bridge = { ...services.bridge, async open(...args: Parameters<typeof services.bridge.open>) {
        const session = await services.bridge.open(...args)
        await beforeDispatch()
        return session
      } }
      return {
        native: createNativeEngine({ ...services, providers: { adapterFor: () => adapter,
          modelInfo: async () => { await beforeDispatch(); return undefined } } }),
        'claude-code': createClaudeCodeEngine({ ...services, bridge, query }),
        codex: createCodexEngine({ ...services, providers, bridge, codex: () => ({
          startThread: () => thread(), resumeThread: id => thread(id)
        }) })
      }
    } })
    const { dataDir, store, bus, skills, tools } = h.services
    Object.assign(skills, createSkillService({ dataDir, homeDir: join(dataDir, 'home'), store, bus }))
    tools.register(skillTools({ skills })[0]!)
    const providerId = kind === 'native' ? h.providerId :
      h.providers.save({ kind, label: kind, defaultModelId: '', enabled: true }).id
    const bot = h.bot('Reviewer', { model: { providerId, modelId: kind === 'native' ? 'test-model' : 'default' } })
    const chat = h.runtime.openDm(bot.id)
    const skill = skills.save({ ownerBotId: bot.id, name: 'draft', description: 'Check copy', body: 'PRIVATE_RULE' })
    const choice = prepareSkill(h.services, { botId: bot.id, revision: recipientRevision(store, bot),
      skillId: skill.id, name: skill.name, updatedAt: skill.updatedAt })
    let nonce = 0
    const select = (attachmentPaths: string[] = [], text = 'Review this passage') =>
      h.runtime.send({ conversationId: chat.id, text, mentions: [], mentionsEveryone: false,
        attachmentPaths, clientNonce: 'selected-' + ++nonce, selectedSkills: [choice] })
    return { chat, bot, select, requests }
  }

  it('uses a fresh session for the skill, then replays visible history without its instructions', async () => {
    const { chat, bot, select, requests } = setup()
    const session = () => h.services.store.botContext.get(chat.id, bot.id).engineSessionId
    await h.send(chat.id, 'Opening context')
    if (kind !== 'native') expect(session()).toBe('session-1')
    await select()
    await h.runtime.idle()
    expect(requests[1]?.prompt).toContain('Opening context')
    expect(requests[1]?.prompt).toContain('Review this passage')
    expect(requests[1]?.prompt).toContain('PRIVATE_RULE')
    expect(requests[1]?.resume).toBeUndefined()
    if (kind === 'claude-code') expect(requests[1]?.persist).toBe(false)
    expect(session()).not.toBe('session-2')
    await h.send(chat.id, 'Ordinary follow-up')
    expect(requests).toHaveLength(3)
    expect(requests[2]?.resume).toBeUndefined()
    expect(requests[2]?.prompt).toContain('Ordinary follow-up')
    expect(requests[2]?.prompt).toContain('Visible answer 2')
    expect(requests[2]?.prompt).not.toContain('PRIVATE_RULE')
  })

  it.each(['revoke', 'stop queued'])('withholds the skill and its attachment after %s', async action => {
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const waiting = vi.fn(() => held)
    const { chat, select, requests } = setup(waiting)
    await (action === 'revoke' ? select(['private-draft.txt']) : select([], 'First pending request'))
    try {
      await vi.waitFor(() => expect(waiting).toHaveBeenCalled())
      if (action === 'revoke') h.services.tools.setPermission('skill', 'never')
      else {
        await select(['private-draft.txt'])
        h.runtime.stop(chat.id)
      }
    } finally { release(); await h.runtime.idle() }
    expect(requests).toHaveLength(0)
    expect(h.services.bridge.closed).toBe(h.services.bridge.opened)
    await h.send(chat.id, 'Next ordinary message')
    expect(requests).toHaveLength(1)
    expect(requests[0]?.prompt).toContain('Next ordinary message')
    expect(requests[0]?.prompt).not.toMatch(/PRIVATE_RULE|Review this passage|First pending request|private-draft\.txt/)
  })
})
