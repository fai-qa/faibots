import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve, relative, join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const rawExtensions = new Set(['.har', '.pcap', '.pcapng', '.saz', '.asar', '.dmp', '.sqlite', '.sqlite3'])
const textExtensions = new Set(['.md', '.txt', '.json', '.ts', '.tsx', '.js', '.mjs', '.cjs', '.yml', '.yaml', '.html', '.css', '.py', '.ps1'])
const normalize = value => value.replaceAll('\\', '/').toLowerCase()

/** Reports locations and rule names only; never prints matched private content. */
export function inspectContent(name, bytes, options = {}) {
  const problems = [], path = normalize(name), base = path.split('/').at(-1)
  if (!options.runtime && (rawExtensions.has(extname(path)) || /(^|\/)(?:\.research|\.evidence|\.captures)(\/|$)/.test(path))) problems.push('raw-local-artifact')
  if (/^\.env(?:\.|$)/.test(base) || /^(secrets\.json|faibots\.db(?:-.*)?)$/.test(base)) problems.push('local-secrets-or-profile')
  const hash = createHash('sha256').update(bytes).digest('hex')
  if (options.forbiddenSha256?.includes(hash)) problems.push('excluded-file-digest')
  const text = bytes.toString('utf8')
  if (options.forbiddenStrings?.some(value => value && text.toLowerCase().includes(value.toLowerCase()))) problems.push('excluded-content')
  if (textExtensions.has(extname(path))) {
    if (/\bev_[a-f0-9]{64}\b/.test(text)) problems.push('private-evidence-reference')
    if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) problems.push('private-key')
    const home = options.home ?? homedir()
    if (home && normalize(text).includes(normalize(home))) problems.push('local-profile-path')
  }
  return [...new Set(problems)]
}

function walk(directory) {
  const paths = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isSymbolicLink()) throw new Error('Packaged output contains a symbolic link: ' + entry.name)
    if (entry.isDirectory()) paths.push(...walk(path))
    else if (entry.isFile()) paths.push(path)
  }
  return paths
}

export function checkRelease(args, cwd = root) {
  const options = {}, values = new Map()
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index], value = args[index + 1]
    if (!['--directory', '--base', '--manifest'].includes(key) || !value || values.has(key)) throw new Error('Use --directory PATH, --base REVISION and/or --manifest PATH.')
    values.set(key, value)
  }
  if (values.has('--manifest')) {
    const manifest = JSON.parse(readFileSync(resolve(values.get('--manifest')), 'utf8'))
    for (const field of ['forbiddenSha256', 'forbiddenStrings']) {
      if (manifest[field] !== undefined && (!Array.isArray(manifest[field]) || manifest[field].some(v => typeof v !== 'string' || !v))) throw new Error('Invalid release exclusion manifest.')
      options[field] = manifest[field]
    }
  }
  const findings = [], seen = new Set()
  const scan = (name, bytes) => {
    for (const rule of inspectContent(name, bytes, options)) findings.push({ path: name, rule })
  }
  if (values.has('--directory')) {
    options.runtime = true
    const directory = resolve(values.get('--directory'))
    for (const path of walk(directory)) { scan(relative(directory, path), readFileSync(path)); seen.add(path) }
  } else {
    const git = (...params) => execFileSync('git', params, { cwd, maxBuffer: 256 * 1024 * 1024 })
    const paths = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').toString('utf8').split('\0').filter(Boolean)
    for (const path of new Set(paths)) {
      const full = resolve(cwd, path)
      let stat
      try { stat = lstatSync(full) } catch (error) { if (error.code === 'ENOENT') continue; throw error }
      if (stat.isSymbolicLink()) { findings.push({ path, rule: 'tracked-symbolic-link' }); continue }
      if (stat.isFile()) { scan(path, readFileSync(full)); seen.add(path) }
    }
    if (values.has('--base')) {
      const base = git('rev-parse', '--verify', values.get('--base') + '^{commit}').toString().trim()
      const commits = git('rev-list', `${base}..HEAD`).toString().trim().split('\n').filter(Boolean)
      for (const commit of commits) {
        const changed = git('diff-tree', '--root', '--no-commit-id', '--name-only', '-r', '-z', '--diff-filter=ACMRT', commit).toString().split('\0').filter(Boolean)
        for (const path of changed) { scan(`${commit.slice(0, 12)}/${path}`, git('show', `${commit}:${path}`)); seen.add(`${commit}/${path}`) }
      }
    }
  }
  return { checked: seen.size, findings }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const result = checkRelease(process.argv.slice(2)); console.log(JSON.stringify(result, null, 2)); process.exitCode = result.findings.length ? 1 : 0 }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
