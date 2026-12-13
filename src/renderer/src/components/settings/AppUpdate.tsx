import { useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { OFFICIAL_RELEASE_PAGE, type UpdateCheck } from '@shared/app-update'
import { invoke } from '../../lib/bridge'
import { Button } from '../ui/Button'

const problems = {
  'network': 'Couldn’t reach GitHub. Check your connection and try again.',
  'rate-limit': 'GitHub’s request limit was reached. Try again later.',
  'no-release': 'GitHub has no published stable release available.',
  'release-data': 'The stable release details could not be verified. Check the official release page.',
  'installed-version': 'This build’s version could not be compared with a published release.',
  'browser-preview': 'Open the faibots desktop app to check its installed version.',
  'service': 'GitHub could not complete the update check. Try again later.'
}
function statusText(result: UpdateCheck) {
  if (result.status === 'unavailable') return problems[result.reason]
  if (result.status === 'current') return `You’re up to date. Version ${result.latestVersion} is the latest stable release.`
  if (result.status === 'ahead') return `Your ${result.installedPrerelease ? 'prerelease' : 'installed'} build (${result.installedVersion}) is ahead of the latest stable release (${result.latestVersion}).`
  return `Version ${result.latestVersion} is available. You’re using ${result.installedPrerelease ? 'prerelease ' : ''}${result.installedVersion}.`
}

export function AppUpdate() {
  const pending = useRef(false)
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<UpdateCheck>()
  async function check() {
    if (pending.current) return
    pending.current = true
    setResult(undefined)
    setChecking(true)
    try { setResult(await invoke('app:check-update', undefined)) }
    catch { setResult({ status: 'unavailable', reason: 'service' }) }
    finally { pending.current = false; setChecking(false) }
  }
  return <section aria-labelledby="software-updates-title" className="space-y-3 rounded-xl border border-line-soft p-4">
    <h3 id="software-updates-title" className="text-ui font-semibold text-fg">Software updates</h3>
    <p className="text-[12.5px] text-fg-2" role="status" aria-live="polite">
      {checking ? 'Checking GitHub for the latest stable release…' : result ? statusText(result) : 'Check GitHub for the latest stable Windows release.'}
    </p>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Button size="sm" disabled={checking} onClick={() => void check()}>{checking ? 'Checking…' : 'Check for updates'}</Button>
      <a href={OFFICIAL_RELEASE_PAGE} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-control text-xs font-medium text-accent-fg hover:underline">
        {result?.status === 'available' ? 'View update' : 'Official release page'} <ExternalLink size={12} aria-hidden="true" />
      </a>
    </div>
  </section>
}
