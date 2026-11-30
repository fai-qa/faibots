import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { inspectContent } from './check-release-content.mjs'

test('reports rules without leaking excluded contents', () => {
  const marker = 'fictional-private-marker'
  const result = inspectContent('notes.md', Buffer.from(marker), { forbiddenStrings: [marker] })
  assert.deepEqual(result, ['excluded-content'])
  assert(!JSON.stringify(result).includes(marker))
})
test('recognizes raw captures, local profiles, private evidence and excluded bytes', () => {
  assert.deepEqual(inspectContent('capture.har', Buffer.from('{}')), ['raw-local-artifact'])
  assert.deepEqual(inspectContent('nested/secrets.json', Buffer.from('{}')), ['local-secrets-or-profile'])
  assert.deepEqual(inspectContent('notes.md', Buffer.from('ev_' + 'a'.repeat(64))), ['private-evidence-reference'])
  const bytes = Buffer.from('fictional binary')
  assert.deepEqual(inspectContent('asset.bin', bytes, { forbiddenSha256: [createHash('sha256').update(bytes).digest('hex')] }), ['excluded-file-digest'])
})
test('permits original code, provider labels and packaged app containers', () => {
  assert.deepEqual(inspectContent('providers.ts', Buffer.from('Grok model provider')), [])
  assert.deepEqual(inspectContent('resources/app.asar', Buffer.from('owned app'), { runtime: true }), [])
})
