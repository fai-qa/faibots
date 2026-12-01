/** Audit a built application or ASAR without reading the builder's user profile.
 * Diagnostics contain rule IDs and package-relative paths, never matching values.
 */
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as asar from '@electron/asar'

const patterns = [
  ['provider-key', /\bsk-(?:proj-|ant-api\d+-|or-v1-)?[A-Za-z0-9_-]{28,8192}\b/g],
  ['xai-provider-key', /\bxai-[A-Za-z0-9_]{32,8192}\b/g],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,8192}|github_pat_[A-Za-z0-9_]{40,8192})\b/g],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['aws-access-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{20,8192}\b/g],
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----(?:\s|\\[rn])+(?:[A-Za-z0-9+/=\r\n]|\\[rn]){32,4096}/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{20,8192}\.[A-Za-z0-9_-]{20,8192}\.[A-Za-z0-9_-]{20,8192}\b/g]
]

const privateNames = /^(?:\.git|\.codex|\.claude|\.aws|\.azure|\.ssh|\.npmrc|\.env(?:\..*)?|auth\.json|credentials\.json|secrets\.json|faibots\.db(?:-wal|-shm)?|history\.jsonl)$/i

// The pinned Zod dependency includes a public JWT-format test fixture. Permit only
// that exact file and rule, with its full contents pinned. Any edit fails closed.
// No application path, provider credential, or arbitrary dependency is exempt.
const fixtures = [{
  path: 'node_modules/zod/src/v4/mini/tests/string.test.ts',
  sha256: 'f4ebdab74387516508d0ce96a56979fe06af7e2425dccc13d34c0a229ba3a050',
  rule: 'jwt'
}]

const normalize = value => value.replaceAll('\\', '/')
const safePath = value => {
  let text = value
  for (const [, pattern] of patterns) { pattern.lastIndex = 0; text = text.replace(pattern, '[credential]') }
  return text
}
const contained = (root, child) => {
  const rel = relative(root, child)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

export function checkPackagedCredentials(input) {
  const target = resolve(input)
  const findings = [], allowedFixtures = [], scanned = new Set()
  let files = 0, bytes = 0, archives = 0
  const add = (rule, path) => {
    path = safePath(path)
    if (!findings.some(item => item.rule === rule && item.path === path)) findings.push({ rule, path })
  }
  const pathCheck = (name, display = name) => {
    if (normalize(name).split('/').some(part => privateNames.test(part))) add('private-state-path', display)
    for (const [rule, pattern] of patterns) {
      pattern.lastIndex = 0
      if (pattern.test(name)) add(`${rule}-in-path`, display)
    }
  }
  const contentCheck = (name, buffer, memberPath) => {
    files++; bytes += buffer.length
    let digest
    const hits = new Set()
    // Scan binary and text bytes alike. Overlap covers the longest bounded rule.
    for (let offset = 0; offset < buffer.length; offset += 1024 * 1024) {
      const text = buffer.subarray(Math.max(0, offset - 32768), offset + 1024 * 1024).toString('latin1')
      for (const [rule, pattern] of patterns) {
        pattern.lastIndex = 0
        if (pattern.test(text)) hits.add(rule)
      }
    }
    for (const rule of hits) {
      const known = memberPath && fixtures.find(item => item.path === memberPath && item.rule === rule)
      if (known) digest ??= createHash('sha256').update(buffer).digest('hex')
      if (known && digest === known.sha256) allowedFixtures.push({ rule, path: safePath(name), reason: 'Pinned public dependency test fixture' })
      else add(rule, name)
    }
  }
  const inspectArchive = (file, display) => {
    archives++
    for (const raw of asar.listPackage(file)) {
      const member = normalize(raw).replace(/^\//, '')
      const name = `${display}:${member}`
      if (!member || member.split('/').some(part => part === '..' || part === '.' || part.includes(':'))) {
        add('unsafe-archive-path', name); continue
      }
      pathCheck(member, name)
      const native = member.split('/').join(sep)
      const entry = asar.statFile(file, native, false)
      if (entry.link) { add('linked-package-file', name); continue }
      if (entry.files) continue
      if (entry.unpacked) {
        const unpackedRoot = `${file}.unpacked`
        const actual = resolve(unpackedRoot, native)
        if (!contained(unpackedRoot, actual)) { add('unsafe-archive-path', name); continue }
        // Inspect every path component before reading an unpacked member.
        let current = actual
        let linked = false
        while (contained(unpackedRoot, current)) {
          if (existsSync(current) && lstatSync(current).isSymbolicLink()) { linked = true; break }
          if (current === unpackedRoot) break
          current = dirname(current)
        }
        if (linked) { add('linked-package-file', name); continue }
        scanned.add(actual)
        contentCheck(name, readFileSync(actual), member)
      } else contentCheck(name, asar.extractFile(file, native), member)
    }
  }
  const walk = (file, display) => {
    if (scanned.has(file)) return
    scanned.add(file)
    pathCheck(display)
    const stat = lstatSync(file)
    if (stat.isSymbolicLink()) { add('linked-package-file', display); return }
    if (stat.isDirectory()) {
      for (const name of readdirSync(file).sort()) walk(resolve(file, name), display ? `${display}/${name}` : name)
    } else if (stat.isFile()) {
      if (file.toLowerCase().endsWith('.asar')) inspectArchive(file, display)
      else contentCheck(display, readFileSync(file))
    } else add('unsupported-package-entry', display)
  }
  try { walk(target, lstatSync(target).isDirectory() ? '' : normalize(target).split('/').at(-1)) }
  catch { add('package-scan-failed', 'selected package') }
  if (files === 0) add('empty-package', 'selected package')
  return {
    passed: findings.length === 0, files, bytes, archives, findings, allowedFixtures,
    scope: 'All inventoried package file bytes checked for named credential patterns and known private state paths. No user profile read.',
    limitation: 'Pattern checks cannot prove the absence of every possible secret. They do not scan remote services or Git history.'
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) {
    console.error('Usage: node scripts/check-packaged-credentials.mjs <built-app-directory-or-asar>')
    process.exitCode = 2
  } else {
    const report = checkPackagedCredentials(process.argv[2])
    console.log(JSON.stringify(report, null, 2))
    process.exitCode = report.passed ? 0 : 1
  }
}
