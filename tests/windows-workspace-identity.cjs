// A workspace travels with a bot, never with a reusable mention.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { DatabaseSync } = require('node:sqlite')
const { join, dirname } = require('node:path')
const journey = require('./fixtures/windows-journey.cjs')

const file = 'work-check.txt'
const marker = 'original-specialist-private-note'
const lastUser = request => {
  const content = request.messages.findLast(m => m.role === 'user').content
  assert.match(content, /\[User\] /, 'The file exercise uses an anonymous sender')
  return content.split('[User] ').at(-1)
}
const output = request => request.messages.at(-1).role === 'tool' ? request.messages.at(-1).content : undefined

journey(__filename, {
  stages: ['seed', 'upgrade', 'reopen'],
  models: ['test-workspace'],
  beforeStage({ stage, profile }) {
    if (stage !== 'upgrade') return
    // Shape only this closed, disposable profile like a pre-upgrade installation.
    const db = new DatabaseSync(join(profile, 'faibots.db'))
    try {
      db.exec("update settings set data = json_remove(data, '$.workspaceOrigins')")
      assert.equal(db.prepare('pragma integrity_check').get().integrity_check, 'ok')
    } finally { db.close() }
  },
  reply(request, calls) {
    if (output(request) !== undefined) return 'Finished ' + lastUser(request)
    const write = lastUser(request).startsWith('Save')
    const args = write ? { path: file, content: lastUser(request) === 'Save original' ? marker : 'replacement only' } :
      lastUser(request) === 'Read second after restart' ? { path: file, limit: 1 } : { path: file }
    return { tool_calls: [{ index: 0, id: 'file-' + calls.length, type: 'function',
      function: { name: write ? 'write_file' : 'read_file', arguments: JSON.stringify(args) } }] }
  },
  async run({ stage, profile, invoke, wait, baseUrl, button, evaluate }) {
    const root = join(profile, 'workspaces')
    assert.equal((await invoke('settings:get')).workspaceRoot, root)
    const proofPath = join(profile, 'test-workspaces.json')
    async function task(botId, text) {
      const { id: conversationId } = await invoke('conv:open-dm', { botId })
      await invoke('conv:send', { conversationId, text, clientNonce: randomUUID(), mentions: [], mentionsEveryone: false, attachmentPaths: [] })
      await wait(text, async () => (await invoke('conv:entries', { conversationId })).entries.some(e => !e.isStreaming && e.text === 'Finished ' + text))
    }
    if (stage === 'seed') {
      await invoke('settings:update', { userName: '' })
      const provider = await invoke('providers:save', { kind: 'openai-compatible', label: 'Workspace proof', baseUrl,
        enabled: true, defaultModelId: 'test-workspace' })
      const model = { providerId: provider.id, modelId: 'test-workspace' }
      const handle = 'reports' + randomUUID().slice(-6)
      const first = await invoke('bots:create', { name: 'First specialist', handle, model })
      const original = join(root, handle)
      mkdirSync(original, { recursive: true })
      writeFileSync(join(original, 'older.txt'), marker)
      writeFileSync(proofPath, JSON.stringify({ first, handle, model }))
      assert.deepEqual((await invoke('settings:get')).workspaceOrigins.handles, {})
      return
    }
    if (stage === 'upgrade') {
      const { first, handle, model } = JSON.parse(readFileSync(proofPath, 'utf8'))
      const folder = await invoke('bots:workspace', { id: first.id })
      assert.equal(folder, join(root, handle))
      assert.equal(readFileSync(join(folder, 'older.txt'), 'utf8'), marker)
      await task(first.id, 'Save original')
      assert.equal(dirname(folder), root)
      assert.equal(readFileSync(join(folder, file), 'utf8'), marker)
      const dm = await invoke('conv:open-dm', { botId: first.id })
      const local = (await invoke('conv:entries', { conversationId: dm.id })).entries
        .find(entry => entry.toolCall?.toolName === 'write_file')
      assert(local.toolCall.resultText.includes(join(folder, file)), 'The local card must still show the exact destination')
      const library = (await invoke('library:files', { query: file })).items
      assert(library.some(item => item.id === local.id && item.name === file))
      assert.equal((await invoke('library:read-file', { id: local.id })).body, marker)
      await invoke('bots:update', { id: first.id, patch: { handle: 'renamed' + handle } })
      const second = await invoke('bots:create', { name: 'Replacement', handle, model })
      assert.equal(second.handle, first.handle)
      await task(second.id, 'Read as replacement')
      await task(second.id, 'Save replacement')
      await task(first.id, 'Read as original')
      const replacement = await invoke('bots:workspace', { id: second.id })
      assert.equal(dirname(replacement), root)
      assert.notEqual(folder, replacement)
      assert.equal(readFileSync(join(replacement, file), 'utf8'), 'replacement only')
      assert.equal(await invoke('bots:workspace', { id: first.id }), folder)
      writeFileSync(proofPath, JSON.stringify({ first, second, folder, replacement }))
      return
    }
    const { first, second, folder, replacement } = JSON.parse(readFileSync(proofPath, 'utf8'))
    await task(first.id, 'Read after restart')
    await task(second.id, 'Read second after restart')
    const copies = (await invoke('library:files', { query: file })).items
    assert.equal(copies.length, 2)
    const snapshots = await Promise.all(copies.map(item => invoke('library:read-file', { id: item.id })))
    assert.deepEqual(snapshots.map(row => row.body).sort(), [marker, 'replacement only'].sort())
    await button('Settings')
    await button('Workspace', 'nav[aria-label="Settings sections"]')
    async function choose(bot, expected) {
      await wait('folder selection', () => evaluate(id => {
        const select = document.querySelector('select[aria-label="Choose a bot folder"]')
        if (!select || !Array.from(select.options).some(o => o.value === id)) return false
        select.value = id
        select.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      }, bot.id))
      await wait('matching visible folder', () => evaluate(path => {
        const text = document.querySelector('[aria-label="Bot folder path"]')
        return text?.getClientRects().length && text.textContent === path &&
          [...document.querySelectorAll('[aria-label="Bot files"] button')].some(b => b.textContent === 'Copy path' && !b.disabled)
      }, expected))
    }
    await choose(second, replacement)
    await choose(first, folder)
    await invoke('bots:delete', { id: second.id })
    assert.equal(readFileSync(join(replacement, file), 'utf8'), 'replacement only')
    const third = await invoke('bots:create', { name: 'Third specialist', handle: second.handle, model: second.model })
    await task(third.id, 'Read after deletion')
    await invoke('settings:update', { workspaceRoot: join(profile, 'other workspaces') })
    const changed = await invoke('bots:workspace', { id: first.id })
    assert.equal(dirname(changed), join(profile, 'other workspaces'))
    await choose(first, changed)
    await task(first.id, 'Read at new root')
    await invoke('settings:update', { workspaceRoot: root })
    await choose(first, folder)
    await task(first.id, 'Read at original root')
    assert.equal(readFileSync(join(folder, 'older.txt'), 'utf8'), marker)
  },
  verify(calls) {
    const results = new Map(calls.filter(r => output(r) !== undefined).map(r => [lastUser(r), output(r)]))
    assert.equal(results.size, 9)
    for (const result of results.values()) {
      assert(!result.includes('faibots-journey-'), 'A relative file request exposed the absolute workspace folder in the result')
    }
    const read = name => { assert(results.has(name)); return results.get(name) }
    assert(!read('Read as replacement').includes(marker), 'a reused handle exposed the original private file without approval')
    for (const task of ['Read as original', 'Read after restart', 'Read at original root']) assert(read(task).includes(marker), task)
    assert(read('Read second after restart').includes('replacement only'))
    for (const task of ['Read after deletion', 'Read at new root', 'Read as replacement']) assert.match(read(task), /does not exist/)
    console.log('Passed workspace ownership after rename, folder change, restart and specialist replacement.')
  }
})
