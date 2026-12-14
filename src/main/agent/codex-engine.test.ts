import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workspaceFor } from '../store/workspaces'
import type { CodexOptions, Input, ThreadEvent, ThreadOptions } from '@openai/codex-sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Bot, Entry } from '@shared/domain'
import type { ToolBridge, ToolDefinition } from '../contracts'
import { createToolBridge } from '../mcp/bridge'
import { createCodexEngine, type CodexLike } from './codex-engine'
import { createHarness, type Harness } from './testing/fakes'
import { fileTools } from '../tools/builtin/files'
import { dashboardTool } from '../dashboard/dashboard'

interface CodexRun {
  options: CodexOptions
  resumed?: string
  threadOptions?: ThreadOptions
  input?: Input
}

/** A stand-in for the Codex SDK: each turn plays the next list of events. */
type Turn = ThreadEvent[] | (() => AsyncGenerator<ThreadEvent>)
function fakeCodex(turns: Turn[]) {
  const runs: CodexRun[] = []
  const make = (options: CodexOptions): CodexLike => {
    const run: CodexRun = { options }
    runs.push(run)
    const thread = {
      async runStreamed(input: Input) {
        run.input = input
        const events = turns.shift() ?? []
        return {
          events: typeof events === 'function'
            ? events()
            : (async function* () {
                yield* events
              })()
        }
      }
    }
    return {
      startThread(threadOptions) {
        run.threadOptions = threadOptions
        return thread
      },
      resumeThread(id, threadOptions) {
        run.resumed = id
        run.threadOptions = threadOptions
        return thread
      }
    }
  }
  return { make, runs }
}

const agentMessage = (id: string, text: string, stage: 'item.updated' | 'item.completed' = 'item.completed'): ThreadEvent => ({
  type: stage,
  item: { id, type: 'agent_message', text }
})

describe('Codex engine', () => {
  let h: Harness
  let fake: ReturnType<typeof fakeCodex>
  let bot: Bot
  let savedKey: string | undefined
  let diskProfile: string | undefined
  let httpBridge: ToolBridge | undefined

  const setup = (turns: Turn[], botExtra: Partial<Bot> = {}, apiKey?: string, realBridge = false) => {
    fake = fakeCodex(turns)
    h = createHarness({
      diskProfile,
      engines: (services, providers) => ({
        codex: createCodexEngine({ store: services.store,
          bridge: realBridge ? (httpBridge = createToolBridge({ registry: services.tools })) : services.bridge,
          providers, codex: fake.make })
      })
    })
    const provider = h.providers.save({ kind: 'codex', label: 'Codex', defaultModelId: '', enabled: true, ...(apiKey && { apiKey }) })
    bot = h.services.store.bots.create({ name: 'Builder', soul: 'You ship small, tested changes.', model: { providerId: provider.id, modelId: 'default' }, ...botExtra })
    return h.runtime.openDm(bot.id)
  }

  beforeEach(() => {
    savedKey = process.env['OPENAI_API_KEY']
    process.env['OPENAI_API_KEY'] = 'sk-should-not-leak'
  })
  afterEach(async () => {
    if (savedKey === undefined) delete process.env['OPENAI_API_KEY']
    else process.env['OPENAI_API_KEY'] = savedKey
    await h.runtime.shutdown()
    await httpBridge?.shutdown()
    httpBridge = undefined
    h.cleanup()
    if (diskProfile) rmSync(diskProfile, { recursive: true, force: true })
    diskProfile = undefined
  })

  const entries = (conversationId: string): Entry[] => h.services.store.entries.page(conversationId, { limit: 100 }).entries

  it('starts a thread in the bot’s workspace, sandboxed, with FaiBots tools through the bridge', async () => {
    const dm = setup([
      [
        { type: 'thread.started', thread_id: 'thread-1' },
        { type: 'turn.started' },
        { type: 'item.started', item: { id: 'cmd1', type: 'command_execution', command: 'ls', aggregated_output: '', status: 'in_progress' } },
        { type: 'item.completed', item: { id: 'cmd1', type: 'command_execution', command: 'ls', aggregated_output: 'README.md', exit_code: 0, status: 'completed' } },
        agentMessage('m1', 'Your folder has a README', 'item.updated'),
        agentMessage('m1', 'Your folder has a README.'),
        { type: 'turn.completed', usage: { input_tokens: 50, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 9, reasoning_output_tokens: 0 } }
      ],
      [agentMessage('m2', 'Second.'), { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 } }]
    ])
    await h.send(dm.id, 'what is in my folder?')

    const run = fake.runs[0]!
    expect(run.resumed).toBeUndefined()
    expect(run.threadOptions).toEqual({
      workingDirectory: workspaceFor(h.services.store.settings.get(), bot.id),
      skipGitRepoCheck: true,
      // shell defaults to ask, and Codex cannot ask: read-only until the user says Always.
      sandboxMode: 'read-only',
      approvalPolicy: 'never'
    })
    // Our prompt goes before the first message of the thread.
    expect(typeof run.input === 'string' && run.input).toMatch(/You ship small, tested changes\.[\s\S]*---\n\n\[Alex\] what is in my folder\?$/)
    expect(run.options.configOverrides).toEqual([
      'mcp_servers={ faibots = { url = "http://127.0.0.1:1/mcp", bearer_token_env_var = "FAIBOTS_BRIDGE_TOKEN", tool_timeout_sec = 1800, tools = { ask_user = { approval_mode = "approve" }, read_file = { approval_mode = "approve" }, list_dir = { approval_mode = "approve" }, write_file = { approval_mode = "approve" }, edit_file = { approval_mode = "approve" }, preview_html = { approval_mode = "approve" }, shell = { approval_mode = "approve" }, send_to_agent = { approval_mode = "approve" }, list_bots = { approval_mode = "approve" }, create_bot = { approval_mode = "approve" }, pass_turn = { approval_mode = "approve" }, assign_to_agent = { approval_mode = "approve" }, assignment_status = { approval_mode = "approve" }, wait_for_assignment = { approval_mode = "approve" }, cancel_assignment = { approval_mode = "approve" }, group_work_snapshot = { approval_mode = "approve" }, plan_work = { approval_mode = "approve" }, review_work = { approval_mode = "approve" }, list_routines = { approval_mode = "approve" }, read_handoff = { approval_mode = "approve" }, read_project_result = { approval_mode = "approve" }, save_dashboard_card = { approval_mode = "approve" }, list_dashboard_cards = { approval_mode = "approve" }, publish_dashboard_report = { approval_mode = "approve" } } } }',
      'features.apps=false',
      'features.plugins=false',
      'project_doc_max_bytes=0',
      'project_root_markers=[]',
      'skills.include_instructions=false',
      'features.skip_host_skill_discovery=true',
      'features.skill_search=false',
      'features.hooks=false',
      'features.memories=false',
      'features.multi_agent=false',
      'features.multi_agent_v2=false',
      'features.shell_tool=false',
      expect.stringMatching(/^developer_instructions=.*current request.*supplied facts.*faibots tools/s),
      'features.skill_mcp_dependency_install=false',
      'web_search="disabled"'
    ])
    expect(run.options.env).toMatchObject({ FAIBOTS_BRIDGE_TOKEN: 'test-token' })
    expect(run.options.env).not.toHaveProperty('OPENAI_API_KEY')
    expect(run.options).not.toHaveProperty('apiKey')
    expect(h.services.bridge.closed).toBe(1)

    expect(entries(dm.id).map((e) => [e.kind, e.text])).toEqual([
      ['message', 'what is in my folder?'],
      ['tool-call', 'Running `ls`'],
      ['message', 'Your folder has a README.']
    ])
    expect(entries(dm.id)[1]!.toolCall).toMatchObject({ toolName: 'shell', status: 'done', resultText: 'README.md\n\nexit code 0' })
    expect(h.services.store.botContext.get(dm.id, bot.id).engineSessionId).toBe('thread-1')

    await h.send(dm.id, 'thanks')
    expect(fake.runs[1]!.resumed).toBe('thread-1')
    expect(fake.runs[1]!.input).toBe('[Alex] thanks')
  })

  const done = (id: string): ThreadEvent[] => [{ type: 'thread.started', thread_id: id }, { type: 'turn.started' }, agentMessage('m', 'ok')]
  const resumedOk: ThreadEvent[] = [{ type: 'turn.started' }, agentMessage('m', 'ok')]
  const UPDATED = /^Updated instructions \(these replace any earlier instructions\)/
  const ctx = (id: string) => h.services.store.botContext.get(id, bot.id)

  it('retains a thread for reordered grants and rotates after a connector contract or identity change', async () => {
    const dm = setup([done('first'), resumedOk, done('revised'), done('replacement'), done('removed')], {}, undefined, true)
    const remoteName = 'lookup.notes with.a.very.long.name.which.should.fit.in.the.actual.model.tool.limit'
    const first: ToolDefinition = { name: 'mcp__first', source: 'mcp', remoteName, serverId: 'one', description: 'Find a note',
      inputSchema: { type: 'object', properties: { term: { type: 'string' } } }, defaultPermission: 'ask',
      activityLabel: 'Finding a note', execute: async () => ({ content: [] }) }
    const second = { ...first, name: 'mcp__second', serverId: 'two' }
    let grants = [first, second]
    h.services.mcp.toolsForBot = async () => grants
    await h.send(dm.id, 'one')
    const binding = ctx(dm.id).engineBinding
    const cards = h.services.store.db.prepare('SELECT payload FROM turn_context_receipts').all()
    const catalog = JSON.parse(String(cards[0]!.payload)).tools.filter((t: {name: string}) => t.name.startsWith('mcp__'))
    expect(catalog).toHaveLength(2)
    expect(new Set(catalog.map((t: {exposedAs: string}) => t.exposedAs)).size).toBe(2)
    for (const t of catalog) {
      expect(t.exposedAs).toMatch(/^mcp__fai_apps__[a-zA-Z0-9_-]+$/)
      expect(t.exposedAs.length).toBeLessThanOrEqual(64)
    }
    grants = [second, { ...first, inputSchema: { properties: { term: { type: 'string' } }, type: 'object' } }]
    await h.send(dm.id, 'two')
    expect(fake.runs[1]!.resumed).toBe('first')
    expect(ctx(dm.id).engineBinding).toBe(binding)
    grants = [{ ...first, inputSchema: { type: 'object', required: ['term'] } }, second]
    await h.send(dm.id, 'three')
    expect(fake.runs[2]!.resumed).toBeUndefined()
    grants = [{ ...grants[0]!, serverId: 'replacement' }, second]
    await h.send(dm.id, 'four')
    expect(fake.runs[3]!.resumed).toBeUndefined()
    grants = []
    await h.send(dm.id, 'five')
    expect(fake.runs[4]!.resumed).toBeUndefined()
    expect(fake.runs[4]!.options.configOverrides?.[0]).not.toContain('fai_apps')
  })

  it('omits a workflow task from ordinary resumed and fresh Codex prompts', async () => {
    const dm=setup([done('ordinary'),done('workflow'),resumedOk,done('replacement')])
    await h.send(dm.id,'Keep the ordinary chat context')
    await h.runtime.runAutomated({botId:bot.id,text:'Issue disposable dispatch notice exactly once',
      trigger:{kind:'workflow',workflowId:'route',workflowName:'Dispatch',runId:'run',stepId:'send',stepName:'Notify'}})
    expect(fake.runs[1]!.input).toContain('Issue disposable dispatch notice exactly once')
    await h.send(dm.id,'Ordinary follow-up')
    expect(fake.runs[2]!.resumed).toBe('ordinary')
    expect(fake.runs[2]!.input).toBe('[Alex] Ordinary follow-up')
    h.services.store.botContext.set({...ctx(dm.id),engineSessionId:undefined})
    await h.send(dm.id,'Fresh ordinary turn')
    const replay=String(fake.runs[3]!.input)
    expect(replay).toContain('Keep the ordinary chat context')
    expect(replay).toContain('Fresh ordinary turn')
    expect(replay).not.toContain('Issue disposable dispatch notice exactly once')
  })

  // Only the two anonymous thread checkpoints from the real CLI receipt are replayed.
  const counted = (id: string, input: number, output: number): ThreadEvent[] => [
    ...done(id),
    { type: 'turn.completed', usage: { input_tokens: input, output_tokens: output,
      cached_input_tokens: 0, cache_write_input_tokens: 0, reasoning_output_tokens: 0 } }
  ]
  const usageRows = () => h.services.store.db.prepare(
    'select input_tokens,output_tokens,codex_usage_state from turns order by rowid'
  ).all()

  it('charges the difference between Codex receipts after reopening the database and runtime', async () => {
    diskProfile = mkdtempSync(join(tmpdir(), 'faibots-usage-'))
    const dm = setup([counted('case', 74_811, 471)])
    await h.send(dm.id, 'Draft')
    await h.runtime.shutdown()
    h.cleanup()
    fake = fakeCodex([counted('case', 139_090, 1_086)])
    h = createHarness({ diskProfile, engines: (s, providers) => ({
      codex: createCodexEngine({ store: s.store, bridge: s.bridge, providers, codex: fake.make })
    }) })
    await h.send(dm.id, 'Review')
    expect(fake.runs[0]?.resumed).toBe('case')
    expect(usageRows()).toEqual([
      { input_tokens: 74_811, output_tokens: 471, codex_usage_state: 'measured' },
      { input_tokens: 64_279, output_tokens: 615, codex_usage_state: 'measured' }
    ])
    expect(h.services.store.turns.summary(0, Date.now()+1).rows).toMatchObject([{ inputTokens: 139_090, outputTokens: 1_086 }])
  })

  it('rebaselines a scoped thread after missing usage, a counter reset or an unfinished turn, then counts a fresh thread normally', async () => {
    const first = counted('old', 74_811, 471), second = counted('old', 139_090, 1_086)
    const dm = setup([done('old'), first, second, first, done('old'), second, counted('fresh', 74_811, 471)])
    await h.send(dm.id, 'Start without a usage receipt')
    for (const prompt of ['Import', 'Continue', 'Reset counters', 'Interrupted receipt', 'Resume']) await h.send(dm.id, prompt)
    h.services.store.botContext.clearConversation(dm.id)
    await h.send(dm.id, 'Start fresh')
    expect(usageRows().map(r=>[r.codex_usage_state,r.input_tokens,r.output_tokens])).toEqual([
      ['unknown',0,0], ['unknown',0,0], ['measured',64_279,615], ['unknown',0,0], ['unknown',0,0], ['unknown',0,0], ['measured',74_811,471]
    ])
    expect(h.services.store.turns.summary(0,Date.now()+1).rows[0]?.unreportedTurns).toBe(5)
  })

  it('resends the system block on a resumed thread only after it changed', async () => {
    const dm = setup([done('t1'), resumedOk, resumedOk, resumedOk])
    await h.send(dm.id, 'one')
    await h.send(dm.id, 'two')
    expect(fake.runs[1]!.input).toBe('[Alex] two')
    h.services.store.bots.update(bot.id, { soul: 'You are now terse.' })
    await h.send(dm.id, 'three')
    const input = fake.runs[2]!.input as string
    expect(fake.runs[2]!.resumed).toBe('t1')
    expect(input).toMatch(UPDATED)
    expect(input).toContain('You are now terse.')
    expect(input).toMatch(/---\n\n\[Alex\] three$/)
    await h.send(dm.id, 'four')
    expect(fake.runs[3]!.input).toBe('[Alex] four')
  })

  it('keeps the old hash when a resumed turn fails before turn.started, so the next turn sends the block', async () => {
    const dm = setup([
      done('t1'),
      [{ type: 'item.started', item: { id: 'c', type: 'command_execution', command: 'ls', aggregated_output: '', status: 'in_progress' } }, { type: 'turn.failed', error: { message: 'boom' } }],
      resumedOk,
      resumedOk
    ])
    await h.send(dm.id, 'one')
    const before = ctx(dm.id).systemHash
    expect(before).toBeTruthy()
    h.services.store.bots.update(bot.id, { soul: 'Edited soul.' })
    await h.send(dm.id, 'two')
    expect(fake.runs[1]!.input).toMatch(UPDATED)
    expect(ctx(dm.id).systemHash).toBe(before)
    await h.send(dm.id, 'three')
    expect(fake.runs[2]!.resumed).toBe('t1')
    expect(fake.runs[2]!.input).toMatch(UPDATED)
    await h.send(dm.id, 'four')
    expect(fake.runs[3]!.input).toBe('[Alex] four')
  })

  it('keeps the old hash when a resumed turn is stopped before turn.started', async () => {
    const dm = setup([
      done('t1'),
      async function* () {
        h.runtime.stop(dm.id)
        yield { type: 'turn.started' } as ThreadEvent
      },
      resumedOk,
      resumedOk
    ])
    await h.send(dm.id, 'one')
    const before = ctx(dm.id).systemHash
    h.services.store.bots.update(bot.id, { soul: 'Edited soul.' })
    await h.send(dm.id, 'two')
    expect(fake.runs[1]!.input).toMatch(UPDATED)
    expect(ctx(dm.id).systemHash).toBe(before)
    await h.send(dm.id, 'three')
    expect(fake.runs[2]!.input).toMatch(UPDATED)
    await h.send(dm.id, 'four')
    expect(fake.runs[3]!.input).toBe('[Alex] four')
  })

  it('does not resume a thread made by another engine, and keeps other work state', async () => {
    const dm = setup([done('t2')])
    h.services.store.botContext.set({ ...ctx(dm.id), summary: 'kept', engineSessionId: 'claude-sess', engineBinding: 'claude-code' })
    await h.send(dm.id, 'hi')
    expect(fake.runs[0]!.resumed).toBeUndefined()
    expect(fake.runs[0]!.input as string).toContain('You ship small')
    expect(ctx(dm.id)).toMatchObject({ engineSessionId: 't2', engineBinding: expect.stringMatching(/^codex:/), summary: 'kept' })
  })

  it('does not resume a thread made under another provider', async () => {
    const dm = setup([done('t1'), done('t2')])
    await h.send(dm.id, 'one')
    const other = h.providers.save({ kind: 'codex', label: 'Codex 2', defaultModelId: '', enabled: true })
    h.services.store.bots.update(bot.id, { model: { providerId: other.id, modelId: 'default' } })
    await h.send(dm.id, 'two')
    expect(fake.runs[1]!.resumed).toBeUndefined()
    expect(fake.runs[1]!.input as string).toContain('You ship small')
    expect(ctx(dm.id).engineSessionId).toBe('t2')
  })

  it.each(['unbound', 'old scope', 'account MCP scope'])('carries chat history into a scoped thread for an %s session', async (legacy) => {
    const dm = setup([done('first'), done('scoped'), resumedOk])
    await h.send(dm.id, 'I call the workshop Cedar.')
    const old = ctx(dm.id)
    const engineBinding = legacy === 'unbound' ? undefined : old.engineBinding?.replace(/:chat-scope-v3:[a-f0-9]{64}$/, legacy === 'account MCP scope' ? ':chat-scope-v1' : '')
    h.services.store.botContext.set({ ...old, engineBinding })
    await h.send(dm.id, 'Write the announcement from these facts, in Arabic and English.')
    expect(fake.runs[1]!.resumed).toBeUndefined()
    expect(fake.runs[1]!.input as string).toContain('I call the workshop Cedar.')
    expect(fake.runs[1]!.input as string).toContain('in Arabic and English')
    expect(ctx(dm.id).engineBinding).toMatch(/:chat-scope-v3:[a-f0-9]{64}$/)
    await h.send(dm.id, 'Keep both languages.')
    expect(fake.runs[2]!.resumed).toBe('scoped')
  })

  it('refreshes a v2 thread for artifact instructions, preserving history and resuming v3 afterward', async () => {
    const originalPage = '<html><body>Cedar workshop</body></html>'
    const dm = setup([[...done('old-thread').slice(0, 2), agentMessage('m', originalPage)], done('artifact-thread'), resumedOk], {
      toolPermissions: { shell: 'never', write_file: 'ask', preview_html: 'ask' }
    })
    for (const tool of fileTools({ homeDir: h.services.dataDir, skillDirsForBot: () => [] })) h.services.tools.register(tool)
    await h.send(dm.id, 'Keep the title Cedar workshop and its original HTML source.')
    const old = ctx(dm.id)
    h.services.store.botContext.set({ ...old, engineBinding: old.engineBinding!.replace(/:chat-scope-v3:[a-f0-9]{64}$/, ':chat-scope-v2') })

    await h.send(dm.id, 'Save that page in my workspace and preview it.')
    const fresh = fake.runs[1]!
    expect(fresh.resumed).toBeUndefined()
    expect(fresh.input as string).toContain('Earlier in this conversation:')
    expect(fresh.input as string).toContain('Keep the title Cedar workshop and its original HTML source.')
    expect(fresh.input as string).toContain(originalPage)
    expect(fresh.input as string).toContain('Save that page in my workspace and preview it.')
    expect(fresh.options.configOverrides).toEqual(expect.arrayContaining([
      expect.stringContaining('use the admitted mcp__faibots__write_file'),
      expect.stringContaining('use the admitted mcp__faibots__preview_html'),
      'features.shell_tool=false'
    ]))
    expect(fresh.threadOptions).toMatchObject({ sandboxMode: 'read-only', approvalPolicy: 'never' })
    expect(ctx(dm.id)).toMatchObject({ engineSessionId: 'artifact-thread', engineBinding: expect.stringMatching(/:chat-scope-v3:[a-f0-9]{64}$/) })

    await h.send(dm.id, 'Keep the existing page.')
    expect(fake.runs[2]!.resumed).toBe('artifact-thread')
    expect(fake.runs[2]!.input).toBe('[Alex] Keep the existing page.')
    expect(h.services.store.bots.get(bot.id)?.toolPermissions).toEqual({ shell: 'never', write_file: 'ask', preview_html: 'ask' })
  })

  it('renews the thread when scoped artifact instructions change, then resumes unchanged instructions', async () => {
    const dm = setup([done('writable'), done('preview-only'), resumedOk], {
      toolPermissions: { shell: 'never', write_file: 'ask', preview_html: 'ask' }
    })
    for (const tool of fileTools({ homeDir: h.services.dataDir, skillDirsForBot: () => [] })) h.services.tools.register(tool)
    await h.send(dm.id, 'Keep this workshop context.')
    const originalBinding = ctx(dm.id).engineBinding
    h.services.store.bots.update(bot.id, { toolPermissions: { shell: 'never', write_file: 'never', preview_html: 'ask' } })

    await h.send(dm.id, 'Preview the existing page only.')
    const fresh = fake.runs[1]!
    expect(fresh.resumed).toBeUndefined()
    expect(fresh.input as string).toContain('Keep this workshop context.')
    const instructions = fresh.options.configOverrides!.find(setting => setting.startsWith('developer_instructions='))!
    expect(instructions).not.toContain('mcp__faibots__write_file')
    expect(instructions).toContain('mcp__faibots__preview_html')
    expect(ctx(dm.id).engineBinding).not.toBe(originalBinding)
    expect(fresh.threadOptions).toMatchObject({ sandboxMode: 'read-only', approvalPolicy: 'never' })

    await h.send(dm.id, 'Continue with the same permissions.')
    expect(fake.runs[2]!.resumed).toBe('preview-only')
    expect(h.services.store.bots.get(bot.id)?.toolPermissions.write_file).toBe('never')
  })

  it('explains incompatible scoped sign-in without retrying with account configuration', async () => {
    const dm = setup([done('first'), [{ type: 'turn.failed', error: { message: '401 Unauthorized' } }]])
    await h.send(dm.id, 'First draft')
    await h.send(dm.id, 'Continue')
    expect(fake.runs).toHaveLength(2)
    expect(entries(dm.id).filter(entry => entry.kind === 'event').map(entry => entry.text).join(' ')).toContain('custom credential store')
  })

  it('keeps the thread when the model changes within Codex', async () => {
    const dm = setup([done('t1'), resumedOk])
    await h.send(dm.id, 'one')
    h.services.store.bots.update(bot.id, { model: { providerId: bot.model.providerId, modelId: 'other-model' } })
    await h.send(dm.id, 'two')
    expect(fake.runs[1]!.resumed).toBe('t1')
  })

  it('starts a fresh read-only Codex thread when a workspace mode caps an existing shell grant', async () => {
    const dm = setup([done('workspace-write'), done('reviewed')], { toolPermissions: { shell: 'always' } })
    await h.send(dm.id, 'First draft')
    expect(fake.runs[0]!.threadOptions?.sandboxMode).toBe('workspace-write')
    h.services.store.settings.update({ permissionPreset: 'review' })
    await h.send(dm.id, 'Review the revision')
    expect(fake.runs[1]!.resumed).toBeUndefined()
    expect(fake.runs[1]!.threadOptions?.sandboxMode).toBe('read-only')
    expect(fake.runs[1]!.options.configOverrides).toContain('features.shell_tool=false')
    expect(h.services.store.bots.get(bot.id)?.toolPermissions.shell).toBe('always')
  })

  it('uses a read-only sandbox when the bot may never run commands, and a stored key when there is one', async () => {
    const dm = setup([[agentMessage('m', 'ok')]], { toolPermissions: { shell: 'never' } }, 'sk-codex-key')
    await h.send(dm.id, 'look around')
    expect(fake.runs[0]!.threadOptions?.sandboxMode).toBe('read-only')
    expect(fake.runs[0]!.options.configOverrides).toContain('features.shell_tool=false')
    expect(fake.runs[0]!.options.apiKey).toBe('sk-codex-key')
  })

  it.each(['ask', 'never'] as const)('explains admitted app artifact tools with %s permission without relaxing the native sandbox', async (permission) => {
    const dm = setup([done('artifact-thread'), resumedOk], {
      toolPermissions: { shell: 'never', write_file: permission, preview_html: permission, save_dashboard_card: permission }
    })
    for (const tool of fileTools({ homeDir: h.services.dataDir, skillDirsForBot: () => [] })) h.services.tools.register(tool)
    h.services.tools.register(dashboardTool(h.services.store.db, h.services.bus))
    await h.send(dm.id, 'Save a self-contained workshop.html in the workspace and preview it.')
    await h.send(dm.id, 'Continue the same requested artifact.')
    expect(fake.runs[1]!.resumed).toBe('artifact-thread')
    for (const run of fake.runs) {
      expect(run.threadOptions).toMatchObject({ sandboxMode: 'read-only', approvalPolicy: 'never' })
      expect(run.options.configOverrides).toContain('features.shell_tool=false')
      const setting = run.options.configOverrides!.find(value => value.startsWith('developer_instructions='))!
      const instructions = JSON.parse(setting.slice('developer_instructions='.length)) as string
      expect(instructions).toContain('native filesystem sandbox and faibots app tools have separate permission checks')
      expect(instructions).toContain('only within the current requested scope')
      expect(instructions).toContain('Never use another tool or path to bypass a denial')
      if (permission === 'ask') {
        expect(instructions).toContain('When the current request requires a workspace file, use the admitted mcp__faibots__write_file')
        expect(instructions).toContain('When the current request requires an HTML preview of a saved workspace file, use the admitted mcp__faibots__preview_html')
        expect(instructions).toContain('through the app workspace and approval checks')
        expect(instructions).toContain('mcp__faibots__save_dashboard_card')
        expect(instructions).toContain('faibots present its native approval')
        expect(instructions).toContain('only after the tool succeeds')
      } else {
        expect(instructions).not.toContain('mcp__faibots__write_file')
        expect(instructions).not.toContain('mcp__faibots__preview_html')
        expect(instructions).not.toContain('mcp__faibots__save_dashboard_card')
      }
    }
    expect(h.services.store.bots.get(bot.id)?.toolPermissions).toEqual({
      shell: 'never', write_file: permission, preview_html: permission, save_dashboard_card: permission
    })
  })

  it.each(['allow_once', 'deny'] as const)('routes file tools through real app approvals: %s', async (decision) => {
    diskProfile = mkdtempSync(join(tmpdir(), 'faibots-codex-bridge-'))
    const shared = join(diskProfile, 'shared')
    const target = join(shared, 'cart.js')
    mkdirSync(shared)
    writeFileSync(target, 'original cart', 'utf8')
    const results: { name: string; isError: boolean; text: string }[] = []
    let completed = false
    const permissions = { shell: 'ask', list_dir: 'ask', edit_file: 'ask' } as const
    const dm = setup([async function* () {
      const run = fake.runs[0]!
      const config = run.options.configOverrides!.find(value => value.startsWith('mcp_servers='))!
      expect(config).toContain('list_dir = { approval_mode = "approve" }')
      expect(config).toContain('edit_file = { approval_mode = "approve" }')
      expect(run.threadOptions).toMatchObject({ sandboxMode: 'read-only', approvalPolicy: 'never' })
      expect(run.options.configOverrides).toContain('features.shell_tool=false')
      const url = /url = "([^"]+)"/.exec(config)![1]!
      const client = new Client({ name: 'codex-file-test', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${run.options.env!.FAIBOTS_BRIDGE_TOKEN}` } }
      }))
      try {
        expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['list_dir', 'edit_file']))
        for (const call of [
          { name: 'list_dir', arguments: { path: shared } },
          { name: 'edit_file', arguments: { path: target, old_text: 'original cart', new_text: 'repaired cart' } }
        ]) {
          const pending = client.callTool(call)
          await vi.waitFor(() => expect(entries(dm.id).some(entry =>
            entry.approval?.toolName === call.name && entry.approval.status === 'pending')).toBe(true))
          expect(readFileSync(target, 'utf8')).toBe('original cart')
          const approval = entries(dm.id).find(entry => entry.approval?.toolName === call.name && entry.approval.status === 'pending')!.approval!
          h.services.approvals.resolve(approval.approvalId, decision)
          const result = await pending
          results.push({ name: call.name, isError: result.isError === true, text: JSON.stringify(result.content) })
        }
        completed = true
      } finally {
        await client.close()
      }
      yield agentMessage('m', 'File requests finished.')
    }], { toolPermissions: permissions }, undefined, true)
    for (const tool of fileTools({ homeDir: diskProfile, skillDirsForBot: () => [] })) h.services.tools.register(tool)
    await h.send(dm.id, 'Inspect and repair the selected shared cart, asking before each action.')

    expect(completed).toBe(true)
    expect(results.map(result => result.isError)).toEqual([decision === 'deny', decision === 'deny'])
    expect(readFileSync(target, 'utf8')).toBe(decision === 'allow_once' ? 'repaired cart' : 'original cart')
    if (decision === 'allow_once') expect(results[0]!.text).toContain('cart.js')
    else for (const result of results) expect(result.text).toContain('declined')
    expect(entries(dm.id).filter(entry => entry.kind === 'approval').map(entry => entry.approval))
      .toEqual(['list_dir', 'edit_file'].map(toolName => expect.objectContaining({ toolName, status: 'resolved', decision })))
    expect(h.services.store.bots.get(bot.id)?.toolPermissions).toEqual(permissions)
  })

  it('maps connector call cards and declined results back to the exact registry tool', async () => {
    const registryName = 'mcp__test_search'
    const execute = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'Fixture result' }] }))
    const dm = setup([async function* () {
      const { options } = fake.runs[0]!
      const config = options.configOverrides!.find(value => value.startsWith('mcp_servers='))!
      const url = /fai_apps = \{ url = "([^"]+)"/.exec(config)![1]!
      const client = new Client({ name: 'connector-test', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${options.env!.FAIBOTS_BRIDGE_TOKEN}` } }
      }))
      try {
        const [tool] = (await client.listTools()).tools
        for (const decision of ['allow_once', 'deny'] as const) {
          const item = { id: decision, type: 'mcp_tool_call' as const, server: 'fai_apps', tool: tool!.name, arguments: {} }
          yield { type: 'item.started', item: { ...item, status: 'in_progress' } }
          const pending = client.callTool({ name: tool!.name, arguments: {} })
          await vi.waitFor(() => expect(h.services.store.entries.pendingApprovals()).toHaveLength(1))
          const card = h.services.store.entries.pendingApprovals()[0]!.approval!
          expect(card.toolName).toBe(registryName)
          h.services.approvals.resolve(card.approvalId, decision)
          const result = await pending
          yield { type: 'item.completed', item: { ...item, status: 'completed', result: {
            content: [{ type: 'text', text: JSON.stringify(result.content) }], structured_content: null, _meta: result._meta
          } } }
        }
      } finally { await client.close() }
      yield agentMessage('m', 'Finished')
    }], {}, undefined, true)
    h.services.mcp.toolsForBot = async () => [{ name: registryName, remoteName: 'search', serverId: 'fixture',
      source: 'mcp', description: 'Search notes', inputSchema: { type: 'object' }, activityLabel: 'Searching notes',
      defaultPermission: 'ask', execute }]
    await h.send(dm.id, 'Search the fixture')
    expect(execute).toHaveBeenCalledTimes(1)
    expect(entries(dm.id).filter(entry => entry.kind === 'tool-call').map(entry => entry.toolCall)).toMatchObject([
      { toolName: registryName, title: 'Searching notes', status: 'done' },
      { toolName: registryName, title: 'Searching notes', status: 'denied' }
    ])
  })

  it('lets Codex write in its workspace only when shell is set to Always', async () => {
    const dm = setup([[agentMessage('m', 'ok')]], { toolPermissions: { shell: 'always' } })
    await h.send(dm.id, 'fix the build')
    expect(fake.runs[0]!.threadOptions?.sandboxMode).toBe('workspace-write')
    expect(fake.runs[0]!.options.configOverrides).not.toContain('features.shell_tool=false')
  })

  it('shows FaiBots tool calls by their own names and reports failures', async () => {
    const dm = setup([
      [
        { type: 'item.started', item: { id: 't1', type: 'mcp_tool_call', server: 'faibots', tool: 'list_bots', arguments: {}, status: 'in_progress' } },
        {
          type: 'item.completed',
          item: { id: 't1', type: 'mcp_tool_call', server: 'faibots', tool: 'list_bots', arguments: {}, status: 'completed', result: { content: [{ type: 'text', text: '- @helper' }], structured_content: null } }
        },
        { type: 'turn.failed', error: { message: 'usage limit reached' } }
      ]
    ])
    await h.send(dm.id, 'who is there?')
    const all = entries(dm.id)
    expect(all[1]!.toolCall).toMatchObject({ toolName: 'list_bots', title: 'Looking up the other bots', status: 'done', resultText: '- @helper' })
    expect(all.at(-1)).toMatchObject({ kind: 'event', text: 'Builder could not answer: Codex: usage limit reached' })
  })
})
