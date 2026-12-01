import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, relative, isAbsolute, sep } from 'node:path'
import * as asar from '@electron/asar'
import { checkPackagedCredentials } from './check-packaged-credentials.mjs'

const fakeKey = ['sk', 'proj', 'fixture'.repeat(9)].join('-')
const fakeJwt = ['eyJ' + 'A'.repeat(30), 'B'.repeat(30), 'C'.repeat(30)].join('.')
const privateKeyStart = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
const privateKeyEnd = ['-----END', 'PRIVATE KEY-----'].join(' ')
async function fixture(fn) {
  const parent = resolve(tmpdir())
  const root = mkdtempSync(join(parent, 'faibots-package-gate-'))
  try { await fn(root) } finally {
    const rel = relative(parent, resolve(root))
    assert.ok(!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`) && rel.startsWith('faibots-package-gate-'))
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
}
const put = (root, name, content) => {
  const file = join(root, name); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, content)
}

test('accepts ordinary package content and public key-parser marker', () => fixture(root => {
  put(root, 'out/main.js', `const prompt = "hello"; const marker = ${JSON.stringify(privateKeyStart)}; import "xai-responses-language-model.ts";`)
  const result = checkPackagedCredentials(root)
  assert.equal(result.passed, true); assert.equal(result.files, 1)
}))

test('rejects credentials and reports no matching value', () => fixture(root => {
  put(root, 'out/main.js', JSON.stringify({ apiKey: fakeKey }))
  const result = checkPackagedCredentials(root)
  assert.equal(result.passed, false)
  assert.deepEqual(result.findings, [{ rule: 'provider-key', path: 'out/main.js' }])
  assert.equal(JSON.stringify(result).includes(fakeKey), false)
}))

test('scans binary bytes and credentials crossing a chunk boundary', () => fixture(root => {
  put(root, 'runtime.exe', Buffer.concat([Buffer.alloc(1024 * 1024 - 10), Buffer.from(' ' + fakeKey + ' ')]))
  const result = checkPackagedCredentials(root)
  assert.equal(result.passed, false); assert.equal(result.findings[0].rule, 'provider-key')
}))

test('redacts credentials used as filenames too', () => fixture(root => {
  put(root, `${fakeKey}.txt`, 'ordinary content')
  const result = checkPackagedCredentials(root)
  assert.equal(result.passed, false)
  assert.equal(JSON.stringify(result).includes(fakeKey), false)
  assert.equal(result.findings[0].path, '[credential].txt')
  assert.equal(result.findings[0].rule, 'provider-key-in-path')
}))

test('detects large JWT payloads across byte chunks', () => fixture(root => {
  const token = ['eyJ' + 'A'.repeat(30), 'B'.repeat(6000), 'C'.repeat(30)].join('.')
  put(root, 'runtime.bin', Buffer.concat([Buffer.alloc(1024 * 1024 - 3000), Buffer.from(' ' + token + ' ')]))
  const result = checkPackagedCredentials(root)
  assert.equal(result.passed, false)
  assert.ok(result.findings.some(item => item.rule === 'jwt'))
  assert.equal(JSON.stringify(result).includes(token), false)
}))

test('detects a private key encoded inside a JSON string', () => fixture(root => {
  put(root, 'config.json', JSON.stringify({ private_key: [privateKeyStart, 'A'.repeat(64), privateKeyEnd].join('\n') }))
  const result = checkPackagedCredentials(root)
  assert.equal(result.passed, false)
  assert.ok(result.findings.some(item => item.rule === 'private-key'))
}))

test('detects the supported credential formats without retaining their values', () => fixture(root => {
  const values = [
    ['xai-provider-key', ['xai', 'A'.repeat(40)].join('-')],
    ['github-token', 'gh' + 'p_' + 'A'.repeat(40)],
    ['google-api-key', 'AI' + 'za' + 'A'.repeat(35)],
    ['aws-access-key', 'AK' + 'IA' + 'A'.repeat(16)],
    ['slack-token', 'xox' + 'b-' + 'A'.repeat(40)],
    ['private-key', [privateKeyStart, 'A'.repeat(64), privateKeyEnd].join('\n')],
    ['jwt', fakeJwt]
  ]
  for (const [rule, value] of values) put(root, `${rule}.txt`, value)
  const result = checkPackagedCredentials(root)
  for (const [rule, value] of values) {
    assert.ok(result.findings.some(item => item.rule === rule), rule)
    assert.equal(JSON.stringify(result).includes(value), false)
  }
}))

test('rejects private profile directories and state files, including empty directories', () => fixture(root => {
  put(root, 'out/main.js', 'hello')
  for (const name of ['.codex/auth.json', 'secrets.json', 'faibots.db-wal', '.env.production', '.aws/config']) put(root, name, '{}')
  mkdirSync(join(root, '.claude'))
  const result = checkPackagedCredentials(root)
  assert.equal(result.passed, false)
  for (const name of ['.codex', '.claude', 'secrets.json', 'faibots.db-wal', '.env.production', '.aws'])
    assert.ok(result.findings.some(item => item.rule === 'private-state-path' && item.path === name), name)
}))

test('reads packed ASAR members rather than treating the archive as opaque', () => fixture(async root => {
  const source = join(root, 'input'), app = join(root, 'app')
  put(source, 'out/main.js', JSON.stringify({ token: fakeKey }))
  mkdirSync(app)
  await asar.createPackage(source, join(app, 'app.asar'))
  const result = checkPackagedCredentials(app)
  assert.equal(result.archives, 1); assert.equal(result.passed, false)
  assert.ok(result.findings.some(item => item.path === 'app.asar:out/main.js' && item.rule === 'provider-key'))
}))

test('rejects private state inside ASAR', () => fixture(async root => {
  const source = join(root, 'input')
  put(source, '.codex/auth.json', '{}')
  await asar.createPackage(source, join(root, 'app.asar'))
  const result = checkPackagedCredentials(join(root, 'app.asar'))
  assert.equal(result.passed, false)
  assert.ok(result.findings.some(item => item.rule === 'private-state-path'))
}))

test('scans ASAR unpacked members and extra unpacked files', () => fixture(async root => {
  const source = join(root, 'input'), app = join(root, 'app')
  put(source, 'runtime.js', JSON.stringify({ token: fakeKey }))
  mkdirSync(app)
  await asar.createPackageWithOptions(source, join(app, 'app.asar'), { unpack: '*.js' })
  put(app, 'app.asar.unpacked/extra.env', fakeJwt)
  const result = checkPackagedCredentials(app)
  assert.equal(result.passed, false)
  assert.ok(result.findings.some(item => item.rule === 'provider-key'))
  assert.ok(result.findings.some(item => item.rule === 'jwt' && item.path.endsWith('extra.env')))
}))

test('does not exempt changed content at the known fixture path', () => fixture(async root => {
  const source = join(root, 'input')
  put(source, 'node_modules/zod/src/v4/mini/tests/string.test.ts', fakeJwt)
  await asar.createPackage(source, join(root, 'app.asar'))
  const result = checkPackagedCredentials(join(root, 'app.asar'))
  assert.equal(result.passed, false); assert.equal(result.allowedFixtures.length, 0)
  assert.ok(result.findings.some(item => item.rule === 'jwt'))
}))

test('redacts archive filenames even in exact dependency-fixture receipts', () => fixture(async root => {
  const source = join(root, 'input')
  const member = 'node_modules/zod/src/v4/mini/tests/string.test.ts'
  put(source, member, readFileSync(new URL(`../${member}`, import.meta.url)))
  const archive = join(root, `${fakeKey}.asar`)
  await asar.createPackage(source, archive)
  const result = checkPackagedCredentials(archive)
  assert.equal(result.passed, false)
  assert.equal(result.allowedFixtures.length, 1)
  assert.equal(JSON.stringify(result).includes(fakeKey), false)
  assert.ok(result.allowedFixtures[0].path.startsWith('[credential].asar:'))
}))

test('fails closed for missing inputs and invalid archives', () => fixture(root => {
  assert.equal(checkPackagedCredentials(join(root, 'missing')).passed, false)
  put(root, 'broken.asar', 'not an archive')
  assert.ok(checkPackagedCredentials(root).findings.some(item => item.rule === 'package-scan-failed'))
}))
