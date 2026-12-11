import type { UpdateCheck } from '@shared/app-update'

const latestRelease = 'https://api.github.com/repos/fai-qa/faibots/releases/latest'
const maxBytes = 256 * 1024

// Only the published stable version is a comparison target. Prerelease identifiers need no mutual ordering.
const identifier = '[0-9A-Za-z-]+'
const suffix = identifier + '(?:\\.' + identifier + ')*'
const versionPattern = new RegExp('^v?(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(?:-(' + suffix + '))?(?:\\+(' + suffix + '))?$')
function parseVersion(text: unknown) {
  if (typeof text !== 'string' || text.length > 128 || text !== text.trim()) return
  const match = versionPattern.exec(text)
  if (!match || match[4]?.split('.').some(part => /^0[0-9]+$/.test(part))) return
  return { label: text.replace(/^v/, ''), parts: [BigInt(match[1]!), BigInt(match[2]!), BigInt(match[3]!)], prerelease: !!match[4] }
}

async function readMetadata(response: Response): Promise<unknown> {
  if (!response.body) return
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body.cancel()
    return
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const item = await reader.read()
      if (item.done) break
      bytes += item.value.byteLength
      if (bytes > maxBytes) {
        await reader.cancel()
        return
      }
      chunks.push(item.value)
    }
  } finally { reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')) } catch { return }
}

/** A single user-requested metadata check. Never downloads assets or consults provider credentials. */
export async function checkAppUpdate(installedVersion: string, request: typeof fetch = fetch): Promise<UpdateCheck> {
  const installed = parseVersion(installedVersion)
  if (!installed) return { status: 'unavailable', reason: 'installed-version' }
  const signal = AbortSignal.timeout(8000)
  let raw: unknown
  try {
    const response = await request(latestRelease, { signal, redirect: 'error', credentials: 'omit',
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'faibots-update-check' } })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 404) return { status: 'unavailable', reason: 'no-release' }
      if (response.status === 429 || (response.status === 403 && (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'))))
        return { status: 'unavailable', reason: 'rate-limit' }
      return { status: 'unavailable', reason: 'service' }
    }
    raw = await readMetadata(response)
  } catch {
    return { status: 'unavailable', reason: 'network' }
  }
  if (!raw || typeof raw !== 'object') return { status: 'unavailable', reason: 'release-data' }
  const release = raw as Record<string, unknown>
  const latest = parseVersion(release.tag_name)
  if (!latest || latest.prerelease || release.draft !== false || release.prerelease !== false ||
    typeof release.published_at !== 'string' || !Number.isFinite(Date.parse(release.published_at)))
    return { status: 'unavailable', reason: 'release-data' }
  const difference = installed.parts.findIndex((part, i) => part !== latest.parts[i])
  const status = difference < 0 ? (installed.prerelease ? 'available' : 'current')
    : installed.parts[difference]! < latest.parts[difference]! ? 'available' : 'ahead'
  return { status, installedVersion: installed.label, latestVersion: latest.label, installedPrerelease: installed.prerelease }
}
