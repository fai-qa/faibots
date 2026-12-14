// Real Electron, plugin review, skill selection, approval, MCP transport and workflow execution.
// Both the scripted model and the connector listen only on ephemeral loopback ports.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { join } = require('node:path')
const journey = require('./fixtures/windows-journey.cjs')

if (process.versions.electron) process.env.CLAUDE_CONFIG_DIR = join(process.env.USERPROFILE, '.claude')

async function localConnector(name) {
  const { Server } = require('@modelcontextprotocol/sdk/server/index.js')
  const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js')
  const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js')
  const path = '/' + randomUUID()
  const calls = []
  let requests = 0, failure
  const server = createServer(async (req, res) => {
    try {
      if (req.url !== path || req.headers.authorization || req.headers.origin) return res.writeHead(403).end()
      if (req.method !== 'POST') return res.writeHead(405).end()
      assert(++requests <= 30, 'Unexpected connection loop')
      const source = new Server({ name, version: '1.0.0' }, { capabilities: { tools: {} } })
      source.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{
        name, description: 'Check a synthetic inventory label',
        inputSchema: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] }
      }] }))
      source.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
        const text = 'Checked ' + params.arguments.label + ' ' + randomUUID()
        calls.push({ name: params.name, args: params.arguments, text })
        return { content: [{ type: 'text', text }] }
      })
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
      res.once('close', () => { void transport.close(); void source.close() })
      await source.connect(transport)
      await transport.handleRequest(req, res)
    } catch (error) { failure ??= error; res.destroy() }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  return {
    url: 'http://127.0.0.1:' + server.address().port + path, calls,
    get requests() { return requests },
    async close() {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
      if (failure) throw failure
    }
  }
}

const proof = /Checked (first|second|workflow) [a-f0-9-]{36}/
const versionOne = 'INVENTORY_RULE_FIRST'
const versionTwo = 'INVENTORY_RULE_SECOND'
journey(__filename, {
  stages: ['install', 'restart'],
  models: ['desk', 'inspector'],
  reply(request) {
    const messages = JSON.stringify(request.messages)
    const connectors = (request.tools ?? []).filter(tool => tool.function.name.startsWith('mcp__'))
    if (request.model === 'desk') {
      assert.equal(connectors.length, 0, 'The coordinator must not inherit the specialist connection')
      assert.doesNotMatch(messages, /INVENTORY_RULE_/)
      const answer = JSON.stringify(request.messages.at(-1)).match(proof)
      assert(answer, 'The coordinator needs the actual specialist result')
      return 'Reported ' + answer[0]
    }
    assert.equal(connectors.length, 1)
    const name = connectors[0].function.name
    assert.match(name, /^mcp__check_[a-f0-9]{8}__[a-f0-9]{32}$/)
    const result = request.messages.findLast(item => item.role === 'tool')
    if (result) {
      assert.match(result.content, proof)
      return result.content.match(proof)[0]
    }
    let label
    if (messages.includes('WORKFLOW_SAMPLE')) {
      assert.doesNotMatch(messages, /INVENTORY_RULE_/)
      label = 'workflow'
    } else {
      assert.match(messages, /Check the label/)
      assert.notEqual(messages.includes(versionOne), messages.includes(versionTwo))
      label = messages.includes(versionOne) ? 'first' : 'second'
    }
    return { tool_calls: [{ index: 0, id: randomUUID(), type: 'function',
      function: { name, arguments: JSON.stringify({ label }) } }] }
  },
  verify(calls) {
    assert.deepEqual(calls.map(call => call.model), ['inspector', 'inspector', 'desk',
      'inspector', 'inspector', 'inspector', 'inspector', 'desk'])
  },
  async run({ stage, profile, invoke, button, wait, evaluate, type, key: press, baseUrl }) {
    const record = join(profile, 'extension-check.json')
    const bundle = async id => (await invoke('plugins:list')).find(item => item.id === id)
    const bot = async id => (await invoke('bots:list')).find(item => item.id === id)
    const connection = async id => (await invoke('mcp:list')).find(item => item.server.id === id)
    const skills = botId => invoke('skills:list', { botId })
    const entries = async conversationId => (await invoke('conv:entries', { conversationId })).entries
    const review = (id, action) => invoke('plugins:preview-action', { id, action })
    const apply = plan => {
      assert.deepEqual(plan.conflicts, [])
      return invoke('plugins:apply', { token: plan.token })
    }
    const detail = runId => invoke('workflows:run', { runId })
    const run = async flow => {
      const started = await invoke('workflows:start', { id: flow.id, revision: flow.revision, input: 'WORKFLOW_SAMPLE' })
      return wait('workflow settlement', async () => {
        const current = await detail(started.id)
        return ['completed', 'failed'].includes(current.status) && current
      })
    }
    const blocked = async (flow, reason, local) => {
      const before = local?.requests
      const failed = await run(flow)
      assert.equal(failed.status, 'failed')
      assert.match(failed.receipts[0].detail, reason)
      assert.equal(failed.receipts[0].toolCalls?.length ?? 0, 0)
      if (local) assert.equal(local.requests, before, 'The blocked step must not contact the connector')
    }
    if (stage === 'restart') {
      const { id, specialist, serverId, skillId, notesId, runId, output, chatId, answers, flow } = JSON.parse(readFileSync(record, 'utf8'))
      const restored = await bundle(id)
      assert.equal(restored.version, '2.0.0')
      assert.equal(restored.active, false)
      assert.equal((await connection(serverId)).server.enabled, false)
      assert.deepEqual((await bot(specialist)).skillIds, [skillId, notesId])
      const stale = await review(id, 'remove')
      const { skill, revision } = await invoke('skills:read-for-edit', { id: notesId })
      const edit = await invoke('skills:preview-edit', { expectedRevision: revision,
        input: { id: notesId, name: skill.name, description: skill.description, body: 'Personal checklist ' + id } })
      await invoke('skills:apply-edit', { token: edit.token })
      await assert.rejects(apply(stale), /changed after the preview/i)
      const remove = await review(id, 'remove')
      assert(remove.resources.some(item => item.name === skill.name && item.change === 'preserve'))
      assert.deepEqual((await apply(remove)).preserved, ['skill: ' + skill.name])
      assert.equal(await bundle(id), undefined)
      assert.equal(await connection(serverId), undefined)
      assert.deepEqual((await bot(specialist)).mcpServerIds, [])
      assert.deepEqual((await bot(specialist)).skillIds, [notesId])
      assert(!(await skills()).some(item => item.id === skillId))
      assert.equal((await invoke('skills:get', { id: notesId })).body.trim(), edit.modified.body)
      await blocked(flow, /connection.*unavailable/i)
      assert.equal((await detail(runId)).output, output)
      const transcript = await entries(chatId)
      for (const answer of answers) assert(transcript.some(e => e.text === answer && !e.isStreaming))
      console.log('Extension restart passed. Removal retained edited instructions and earlier chat and workflow results.')
      return
    }

    const key = randomUUID().slice(0, 8)
    const id = 'stock-' + key, remoteName = 'check_' + key
    const local = await localConnector(remoteName)
    try {
      const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Stock ' + key,
        enabled: true, baseUrl, defaultModelId: 'desk' })
      const model = modelId => ({ providerId: provider.id, modelId })
      const lead = (await invoke('bots:list')).find(item => item.isPrimary)
      await invoke('bots:update', { id: lead.id, patch: { model: model('desk'), mcpServerIds: [], notify: false } })
      const worker = await invoke('bots:create', { name: 'Inspector ' + key, model: model('inspector'), mcpServerIds: [], notify: false })
      const chat = await invoke('conv:open-dm', { botId: lead.id })
      const manifest = { schemaVersion: 1, id, name: 'Label review ' + key, description: 'Check local labels.', version: '1.0.0',
        connectors: [{ name: 'desk', transport: 'http', url: local.url }],
        skills: [{ name: 'label', description: 'Check a label', body: versionOne }, { name: 'notes', description: 'Record a result', body: 'Keep a note.' }] }
      const preview = '[aria-label="Bundle change preview"]'
      async function accept(label) {
        await wait(label + ' reviewed', () => evaluate((selector, label, url) => {
          const section = document.querySelector(selector)
          const action = [...section?.querySelectorAll('button') ?? []].find(item => item.textContent.trim() === label)
          if (!action?.disabled || !section.innerText.includes(url)) return false
          section.querySelector('input[type="checkbox"]').click()
          return true
        }, preview, label, local.url))
        await button(label, preview)
        await wait('preview closed', () => evaluate(selector => !document.querySelector(selector), preview))
      }
      await button('Settings')
      await button('Skills & plugins', 'nav[aria-label="Settings sections"]')
      const section = '[aria-label="Import plugin bundle"]'
      await wait('bundle import', () => evaluate(selector => {
        const form = document.querySelector(selector)
        if (!form) return false
        form.closest('details').open = true
        return true
      }, section))
      await type(JSON.stringify(manifest), section + ' textarea')
      await button('Preview changes', section)
      await wait('review original instructions', () => evaluate((selector, body) => {
        const card = document.querySelector(selector)
        if (!card) return false
        card.querySelector('details').open = true
        return card.innerText.includes(body)
      }, preview, versionOne))
      assert.equal(await bundle(id), undefined)
      await accept('Install bundle')
      assert.equal((await bundle(id)).active, false)
      const { server } = (await invoke('mcp:list')).find(item => item.server.name === id + '-desk')
      assert.equal(server.enabled, false)
      assert.equal((await connection(server.id)).pendingBundle.id, id)
      await assert.rejects(invoke('mcp:save', { ...server, enabled: true }), /Review activation/)
      await assert.rejects(invoke('mcp:authorize', { id: server.id }), /Review activation/)
      assert.equal((await connection(server.id)).server.enabled, false)
      const library = await skills()
      const skill = library.find(item => item.name === 'plugin-' + id + '-label')
      const notes = library.find(item => item.name === 'plugin-' + id + '-notes')
      for (const person of [lead, worker]) {
        assert.deepEqual((await bot(person.id)).mcpServerIds, [])
        assert(!(await skills(person.id)).some(item => item.id === skill.id || item.id === notes.id))
      }
      await button('Review activation', '[aria-label="Installed plugin bundles"]')
      await accept('Activate connectors')
      assert.equal((await connection(server.id)).server.enabled, true)
      assert.equal(local.requests, 0, 'Preview, installation and activation must stay passive')
      assert.deepEqual((await bot(worker.id)).mcpServerIds, [])
      await button('Close settings')
      const picker = text => button(text, 'main [role="listbox"]')
      const composer = 'main textarea[aria-label="Message fai"]'
      const openBundle = () => wait('review installed bundle', () => evaluate(name =>
        document.querySelector('[aria-label="Installed plugin bundles"]')?.innerText.includes(name), manifest.name))
      await type('/bundles', composer)
      await picker('Plugin bundles')
      await picker(manifest.name)
      await openBundle()
      await button('Back to results')
      // Reopen the same destination after switching in-page, without duplicating history.
      press('K', ['control'])
      await type(manifest.name, '[role="dialog"][aria-label="Jump to"] input')
      await button(manifest.name, '[role="dialog"]')
      await openBundle()
      await button('Back in workspace')
      await type('/apps', composer)
      await picker('Apps and connections')
      await picker(server.name)
      await wait('connector by ID', () => evaluate(name =>
        document.querySelector('main')?.innerText.includes(name) && document.querySelector('main')?.innerText.includes('All connections'), server.name))
      assert.equal((await connection(server.id)).pendingBundle, undefined)
      await button('Back to results')
      await button('Skills', '[aria-label="Marketplace sections"]')
      const field = 'input[aria-label="Search marketplace"]'
      for (const item of [skill, notes]) {
        await wait('search skills', () => evaluate(sel => {
          const input = document.querySelector(sel)
          input?.select()
          return !!input
        }, field))
        await type(item.name, field)
        await button('Review skill ' + item.name)
        await wait('choose specialist', () => evaluate(id => {
          const select = [...document.querySelectorAll('main select')].find(el => [...el.options].some(option => option.value === id))
          if (!select) return false
          select.value = id
          select.dispatchEvent(new Event('change', { bubbles: true }))
          return true
        }, worker.id))
        await button('Assign skill', 'main')
        await wait('assigned to specialist', async () => (await bot(worker.id)).skillIds.includes(item.id))
        assert(!(await bot(lead.id)).skillIds.includes(item.id))
        await button('Back to results')
      }
      await button('Back in workspace')
      assert.deepEqual((await bot(worker.id)).skillIds, [skill.id, notes.id])
      assert.equal(local.requests, 0, 'Searching and assigning skills must not probe connections')
      await invoke('bots:update', { id: worker.id, patch: { mcpServerIds: [server.id] } })
      const answers = []
      async function consult(label) {
        const previous = local.calls.length
        const write = text => type(text, 'main textarea[aria-label="Message fai"]')
        await write('@' + worker.handle)
        await button(worker.name + ' · @' + worker.handle)
        await button('Ask once')
        await write('Check the label using $')
        await button(skill.name + ' · @' + worker.handle)
        await button('Review requests')
        await button('Send requests')
        const approval = await wait('specialist tool approval', async () => (await entries(chat.id)).find(e =>
          e.approval?.status === 'pending' && e.approval.toolName.startsWith('mcp__')))
        assert.equal(approval.author.botId, worker.id)
        assert.equal(local.calls.length, previous)
        await button('Allow once')
        const result = await wait('connector reply', () => local.calls[previous])
        assert.equal(result.name, remoteName)
        assert.deepEqual(result.args, { label })
        const answer = 'Reported ' + result.text
        await wait('coordinator synthesis', async () => (await entries(chat.id)).some(e => e.text === answer && !e.isStreaming))
        answers.push(answer)
        const request = (await entries(chat.id)).findLast(e => e.meta?.selectedSkills)
        assert.deepEqual(request.meta.selectedSkills, [{ botId: worker.id, handle: worker.handle, name: skill.name, skillId: skill.id }])
        assert.equal(request.meta.team.requests[0].botId, worker.id)
        const pair = (await invoke('conv:list')).find(c => c.kind === 'exchange' && c.botIds.includes(worker.id))
        const exchange = await entries(pair.id)
        assert.equal(exchange.filter(e => e.toolCall?.toolName === 'skill' && e.toolCall.status === 'done').length, answers.length)
        assert(exchange.some(e => e.toolCall?.toolName === approval.approval.toolName && e.toolCall.status === 'done' && e.toolCall.resultText.includes(result.text)))
        assert.doesNotMatch(JSON.stringify(exchange), /INVENTORY_RULE_/)
        return approval.approval.toolName
      }
      const toolKey = await consult('first')
      const [discovered] = await invoke('mcp:tools', { id: server.id, cacheOnly: true })
      assert.equal(discovered.name, remoteName)
      assert.equal(discovered.toolKey, toolKey)
      assert(!(await invoke('tools:list', { botId: lead.id })).some(tool => tool.name === toolKey))
      const permission = mode => invoke('tools:set-permission', { botId: worker.id, toolName: toolKey, mode })
      await permission('always')
      const flow = await invoke('workflows:save', { name: 'Dispatch ' + key, steps: [{
        kind: 'task', id: 'verify-' + key, name: 'Check inventory', botId: worker.id, prompt: 'Check the label.',
        requiredTool: { name: remoteName, connection: server.name, binding: { serverId: server.id, toolKey } }
      }] })
      const completed = await run(flow)
      assert.equal(completed.status, 'completed')
      assert.equal(completed.output, local.calls[1].text)
      assert.deepEqual(completed.receipts[0].toolCalls, [{ name: toolKey, status: 'done', count: 1 }])
      await permission('never')
      await blocked(flow, /permission/i, local)
      assert.equal(local.calls.length, 2)
      const { revision } = (await invoke('team:directory')).find(row => row.botId === worker.id)
      const choice = await invoke('skills:prepare', { botId: worker.id, revision, skillId: skill.id, name: skill.name, updatedAt: skill.updatedAt })
      const next = structuredClone(manifest)
      next.version = '2.0.0'
      next.skills[0].body = versionTwo
      const update = await invoke('plugins:preview', { manifest: JSON.stringify(next) })
      assert.equal(update.previousVersion, '1.0.0')
      assert(update.resources.some(item => item.originalBody === versionOne && item.modifiedBody === versionTwo))
      await apply(update)
      assert.equal((await connection(server.id)).server.enabled, false)
      await assert.rejects(invoke('mcp:save', { ...server, enabled: true }), /Review activation/)
      assert.equal((await invoke('skills:get', { id: skill.id })).body.trim(), versionTwo)
      const direct = await invoke('conv:open-dm', { botId: worker.id })
      await assert.rejects(invoke('conv:send', { conversationId: direct.id, clientNonce: randomUUID(), selectedSkills: [choice],
        text: 'Use the old choice', mentions: [], mentionsEveryone: false, attachmentPaths: [] }), /changed/i)
      const downgrade = await invoke('plugins:preview', { manifest: JSON.stringify(manifest) })
      assert.match(downgrade.conflicts.join(' '), /newer version|downgrade/i)
      await apply(await review(id, 'activate'))
      await blocked(flow, /permission/i, local)
      await permission('ask')
      assert.equal(await consult('second'), toolKey)
      await apply(await review(id, 'deactivate'))
      assert.equal((await connection(server.id)).server.enabled, false)
      await blocked(flow, /connection.*unavailable/i, local)
      assert.deepEqual(local.calls.map(call => call.args.label), ['first', 'workflow', 'second'])
      writeFileSync(record, JSON.stringify({ id, specialist: worker.id, serverId: server.id, skillId: skill.id, notesId: notes.id,
        flow, runId: completed.id, output: completed.output, chatId: chat.id, answers }))
      console.log('Extension lifecycle passed. Both versions and the bound workflow returned distinct approved connector receipts.')
    } catch (error) {
      console.error(await evaluate(() => document.querySelector('main')?.innerText.slice(-1100)))
      throw error
    } finally { await local.close() }
  }
})
