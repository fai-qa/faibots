// Model providers: add, edit, test, list models. API keys are write-only.

import clsx from 'clsx'
import { Check, ChevronDown, ChevronRight, CircleX, Fingerprint, KeyRound, Pencil, Plus, Search, Server, Trash, Zap } from 'lucide-react'
import { useState } from 'react'
import type { ProviderConfig, ProviderKind } from '@shared/domain'
import { isDirectModelProvider } from '@shared/provider-capabilities'
import { invoke } from '../../lib/bridge'
import { providerDestinations } from '../../lib/provider-destinations'
import { useData } from '../../store/data'
import { confirmDialog } from '../../store/ui'
import { attempt, refreshProviders, run } from '../../store/actions'
import { useAsync } from '../../lib/hooks'
import { billingFor, kindInfo, PROVIDER_KINDS } from '../../lib/providers'
import { checkProvider, providerStatus } from '../../lib/provider-checks'
import { BillingBadge, Spinner } from '../ui/Badge'
import { TextInput } from '../ui/Field'
import { Button, IconButton } from '../ui/Button'
import { Toggle } from '../ui/Toggle'
import { ProviderEditor } from './ProviderEditor'
import { CodexAccountDetails } from './CodexAccount'
import { DefaultModelSettings } from './GeneralSections'

const providerIcon = (kind: ProviderKind) => kind === 'openai-compatible' ? Server : kind === 'codex' || kind === 'claude-code' ? Fingerprint : KeyRound

export function ProvidersSection() {
  const providers = useData((s) => s.providers)
  const [editing, setEditing] = useState<ProviderConfig | ProviderKind | 'new' | null>(null)
  const tests = useData((s) => s.providerTests)
  const [search, setSearch] = useState('')
  const query = search.trim().toLowerCase()
  const matches = (...values: (string | undefined)[]) => values.some((v) => v?.toLowerCase().includes(query))
  const destinations = providerDestinations(providers)
  const configured = providers.filter((p) => matches(p.label, kindInfo(p.kind).label, p.defaultModelId, p.baseUrl, destinations.get(p.id)?.address, providerStatus(p, tests[p.id])))
  const available = PROVIDER_KINDS.filter((kind) => matches(kind.label, kind.description))
  return (
    <div className="max-w-[760px] space-y-5">
      <DefaultModelSettings />
      <div className="relative">
        <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
        <TextInput type="search" aria-label="Search providers" className="pl-9" placeholder="Search providers, models or sign-in methods" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <section aria-label="Configured providers">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h3 className="text-ui font-semibold text-fg">Configured providers</h3>
          <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>Add provider</Button>
        </div>
        {configured.length ? <ul className="space-y-2">
          {configured.map((p) => <ProviderRow key={p.id + ':' + p.updatedAt} provider={p} address={destinations.get(p.id)!.address} onEdit={() => setEditing(p)} />)}
        </ul> : <p className="rounded-xl border border-line-soft p-4 text-ui text-fg-3">{query ? 'No configured providers match your search.' : 'Choose a provider type below to set up your first connection.'}</p>}
      </section>
      <section aria-label="Available provider types">
        <h3 className="mb-2 text-ui font-semibold text-fg">Available provider types</h3>
        {available.length ? <ul className="divide-y divide-line-soft rounded-xl border border-line-soft">
          {available.map((item) => {
            const Icon = providerIcon(item.kind)
            return <li key={item.kind}>
              <button className="flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-left hover:bg-hover focus-visible:outline-focus"
                aria-label={'Set up ' + item.label} onClick={() => setEditing(item.kind)}>
                <Icon className="shrink-0 text-fg-3" size={16} />
                <span className="min-w-0 flex-1"><span className="block text-ui font-medium text-fg">{item.label}</span>
                  <span className="block text-xs text-fg-3">{item.description}</span></span>
                <Plus size={15} className="shrink-0 text-fg-3" />
              </button>
            </li>
          })}
        </ul> : <p className="text-ui text-fg-3">No provider types match your search.</p>}
      </section>
      {editing && <ProviderEditor provider={typeof editing === 'object' ? editing : null}
        initialKind={typeof editing === 'string' && editing !== 'new' ? editing : undefined} onClose={() => setEditing(null)} />}
    </div>
  )
}

function ProviderRow({ provider, address, onEdit }: { provider: ProviderConfig; address: string; onEdit: () => void }) {
  const test = useData((s) => s.providerTests[provider.id])
  const [testing, setTesting] = useState(false)
  const [showModels, setShowModels] = useState(false)
  const info = kindInfo(provider.kind)
  const Icon = providerIcon(provider.kind)
  const status = providerStatus(provider, test)

  const runTest = async () => {
    setTesting(true)
    if (provider.kind === 'codex') setShowModels(false)
    try {
      await checkProvider(provider)
    } finally {
      setTesting(false)
    }
  }

  const toggle = async (enabled: boolean) => {
    await attempt('providers:save', { id: provider.id, kind: provider.kind, label: provider.label, baseUrl: provider.baseUrl, defaultModelId: provider.defaultModelId, enabled }, "Couldn't save.")
    void refreshProviders()
  }

  const remove = async () => {
    const ok = await confirmDialog({
      title: `Delete ${provider.label}?`,
      body: 'Bots that use it will have no model until you pick another. Its saved key is deleted too.',
      confirmLabel: 'Delete provider',
      danger: true
    })
    if (ok && (await run('providers:delete', { id: provider.id }, "Couldn't delete."))) void refreshProviders()
  }

  return (
    <li aria-label={provider.label} className={clsx('rounded-xl border border-line-soft', !provider.enabled && 'opacity-70')}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-control bg-hover text-fg-2">
          <Icon size={16} />
        </span>
        <div className="min-w-0 flex-[1_1_230px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-ui font-semibold text-fg">{provider.label}</span>
            <span className={clsx('rounded px-1.5 py-0.5 text-[11px] font-medium', status === 'Connected' || status === 'Signed in' ? 'bg-success/12 text-success-fg' : test && !test.ok && provider.enabled ? 'bg-hover text-warn-fg' : 'bg-hover text-fg-3')}>{testing ? 'Checking…' : status}</span>
            <BillingBadge route={billingFor(provider, test?.billing)} />
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12px] text-fg-3">
            <span>{info.label}</span>
            {provider.defaultModelId && <span className="font-mono text-[11.5px]">{provider.defaultModelId}</span>}
            {(provider.baseUrl || isDirectModelProvider(provider)) && <bdi className="break-all font-mono text-[11.5px]">{address}</bdi>}
            {(info.needsKey || provider.hasApiKey) && (
              <span className={clsx('flex items-center gap-1', !provider.hasApiKey && 'text-warn-fg')}>
                <KeyRound size={11} />
                {provider.hasApiKey ? 'Key saved' : 'No key'}
              </span>
            )}
          </div>
        </div>
        <div className="ml-auto flex max-w-full flex-wrap items-center gap-1">
          <Button size="sm" variant="ghost" aria-label={'Check ' + provider.label} icon={Zap} onClick={() => void runTest()} disabled={testing || !provider.enabled}>
            {testing ? 'Checking…' : provider.kind === 'codex' && !provider.hasApiKey ? 'Check account' : 'Test'}
          </Button>
          <Button size="sm" variant="ghost" aria-label={'Models for ' + provider.label} aria-expanded={showModels} disabled={!provider.enabled} icon={showModels ? ChevronDown : ChevronRight} onClick={() => setShowModels((v) => !v)}>
            Models
          </Button>
          <Button size="sm" variant="ghost" aria-label={'Edit ' + provider.label} icon={Pencil} onClick={onEdit}>
            Edit
          </Button>
          <Toggle label={(provider.enabled ? 'Turn off ' : 'Turn on ') + provider.label} checked={provider.enabled} onChange={(v) => void toggle(v)} />
          <IconButton size="sm" icon={Trash} label={`Delete ${provider.label}`} tone="danger" onClick={() => void remove()} />
        </div>
      </div>
      {(testing || test) && (
        <div className="flex items-center gap-2 border-t border-line-soft px-4 py-2 text-[12.5px]">
          {testing ? (
            <Spinner size={13} className="text-fg-3" />
          ) : test?.ok ? (
            <Check size={14} className="text-success-fg" />
          ) : (
            <CircleX size={14} className="text-danger-fg" />
          )}
          <span className={clsx('selectable', test?.ok ? 'text-fg-2' : 'text-danger-fg')}>{testing ? 'Testing the connection…' : test?.message}</span>
        </div>
      )}
      {!testing && test && provider.kind === 'codex' && <CodexAccountDetails result={test} />}
      {showModels && <ModelList providerId={provider.id} />}
    </li>
  )
}

function ModelList({ providerId }: { providerId: string }) {
  const models = useAsync(() => invoke('providers:models', { id: providerId }), [providerId])
  return (
    <div className="border-t border-line-soft px-4 py-2.5">
      {models.loading && !models.data ? (
        <Spinner size={13} className="text-fg-3" />
      ) : models.error ? (
        <p className="text-[12.5px] text-danger-fg">{models.error}</p>
      ) : (models.data ?? []).length === 0 ? (
        <p className="text-[12.5px] text-fg-3">This provider has no model list. Type the model id in a bot's profile.</p>
      ) : (
        <table className="w-full text-left text-[12.5px]">
          <thead>
            <tr className="text-2xs text-fg-4">
              <th className="pb-1 font-medium">Model</th>
              <th className="pb-1 font-medium">Context</th>
              <th className="pb-1 font-medium">Tools</th>
            </tr>
          </thead>
          <tbody>
            {models.data!.map((m) => (
              <tr key={m.id} className="border-t border-line-soft">
                <td className="py-1.5 pr-3">
                  <span className="text-fg">{m.label}</span> {m.label !== m.id && <span className="font-mono text-[11.5px] text-fg-3">{m.id}</span>}
                </td>
                <td className="py-1.5 pr-3 tabular-nums text-fg-3">{m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : '—'}</td>
                <td className="py-1.5 text-fg-3">{m.supportsTools ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
