import { Gauge } from 'lucide-react'
import { useEffect } from 'react'
import { checkProvider } from '../../lib/provider-checks'
import type { ProviderTestResult } from '@shared/ipc'
import { useData } from '../../store/data'
import { openSettings, toast } from '../../store/ui'
import { Button } from '../ui/Button'

type Account = NonNullable<ProviderTestResult['codexAccount']>
type Window = Account['windows'][number]

function period(window: Window): string {
  if (!window.minutes) return window.kind === 'primary' ? 'Primary window' : 'Secondary window'
  if (window.minutes === 10_080) return 'Weekly'
  if (window.minutes % 1440 === 0) return `${window.minutes / 1440}-day`
  if (window.minutes % 60 === 0) return `${window.minutes / 60}-hour`
  return `${window.minutes}-minute`
}

function resetTime(seconds: number) {
  return new Date(seconds * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function CodexAccountShortcut({ compact = false }: { compact?: boolean }) {
  const providers = useData((s) => s.providers)
  const tests = useData((s) => s.providerTests)
  const provider = providers.find((p) => p.kind === 'codex' && p.enabled && !p.hasApiKey && !p.baseUrl)
  const providerId = provider?.id
  const revision = provider?.updatedAt
  useEffect(() => {
    if (!providerId) return
    const refresh = () => {
      if (document.hidden) return
      const current = useData.getState().providers.find((p) => p.id === providerId)
      if (current && current.updatedAt === revision) void checkProvider(current)
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 5 * 60_000)
    return () => window.clearInterval(timer)
  }, [providerId, revision])
  const account = providerId ? tests[providerId]?.codexAccount : undefined
  const weekly = account?.windows.find((w) => w.bucketId.toLowerCase() === 'codex' && w.minutes === 10_080 && (!w.resetsAt || w.resetsAt * 1000 > Date.now()))
  const title = weekly ? `Codex weekly allowance · ${100 - weekly.usedPercent}% remaining${weekly.resetsAt ? ' · resets ' + resetTime(weekly.resetsAt) : ''}` : 'Open Codex account settings'
  return (
    <button type="button" onClick={() => openSettings('providers')} title={title} aria-label={title}
      className={`flex min-w-0 items-center gap-2 rounded-control text-left text-[12px] text-fg-2 hover:bg-hover hover:text-fg ${compact ? 'size-9 justify-center' : 'w-full px-2 py-1.5'}`}>
      <Gauge size={15} aria-hidden="true" />
      {!compact && <span className="flex-1 truncate">Codex account</span>}
      {!compact && weekly && <span className="shrink-0 text-xs tabular-nums">{100 - weekly.usedPercent}% weekly left</span>}
    </button>
  )
}

export function CodexAccountDetails({ result }: { result: ProviderTestResult }) {
  const account = result.codexAccount
  const command = result.codexLoginCommand
  if (command) return (
    <div className="space-y-2 border-t border-line-soft px-4 py-3 text-[12.5px] text-fg-2">
      <p>Run this command in PowerShell. Finish signing in through your browser, then choose Check account.</p>
      <code className="selectable block break-all rounded-control bg-hover p-2">{command}</code>
      <Button size="sm" onClick={() => void navigator.clipboard.writeText(command)
        .then(() => toast('Sign-in command copied', 'success')).catch(() => toast('Select the command to copy it.', 'error'))}>Copy sign-in command</Button>
    </div>
  )
  if (!account) return null
  return (
    <section aria-label="Codex account allowance" className="space-y-2 border-t border-line-soft px-4 py-3 text-[12.5px] text-fg-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <strong className="font-medium text-fg">ChatGPT{account.plan && <> <span className="capitalize">{account.plan === 'prolite' ? 'Pro Lite' : account.plan.replaceAll('_', ' ')}</span></>}</strong>
        {account.email && <span className="selectable break-all">{account.email}</span>}
      </div>
      {account.windows.length > 0 ? (
        <ul className="space-y-2" aria-label="Plan allowance">
          {account.windows.map((w, index) => (
            <li key={index}>
              <div className="flex flex-wrap justify-between gap-x-3">
                <span>{w.bucket.toLowerCase() !== 'codex' && `${w.bucket} · `}{period(w)} allowance</span>
                <strong className="font-medium tabular-nums">{100 - w.usedPercent}% remaining</strong>
              </div>
              <progress value={100 - w.usedPercent} max={100} aria-label={`${w.bucket} ${period(w)} remaining`} className="block h-1 w-full accent-current" />
              {w.resetsAt && <span className="text-[11.5px] text-fg-3">Resets {resetTime(w.resetsAt)}</span>}
            </li>
          ))}
        </ul>
      ) : <p>{account.allowanceUnavailable
        ? 'Couldn’t load your allowance. Choose Check account to try again.'
        : 'Codex has not reported allowance windows for this account.'}</p>}
      <p className="text-[11.5px] text-fg-3">Checked {new Date(account.checkedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · Account-wide usage</p>
    </section>
  )
}
