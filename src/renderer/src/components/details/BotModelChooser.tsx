import { Check, ChevronDown, Cpu, Search, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { Bot, ModelInfo, ModelRoute, ProviderConfig } from '@shared/domain'
import { resolveModelId } from '@shared/provider-catalog'
import { invoke } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { billingFor, routeLabel } from '../../lib/providers'
import { updateBot } from '../../store/actions'
import { useData } from '../../store/data'
import { openSettings } from '../../store/ui'
import { BillingBadge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Dialog, useFocusTrap } from '../ui/Dialog'
import { Floating } from '../ui/Popover'
import { Field, Select, TextInput } from '../ui/Field'

const QUICK_MODELS = 5
const effortLabels = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum' }
const speedLabels = { fast: 'Fast', ultrafast: 'Ultrafast' }

export function ChatModelPicker({ members, group = false }: { members: Bot[]; group?: boolean }) {
  const [open, setOpen] = useState<{ anchor?: DOMRect } | null>(null)
  const providers = useData(s => s.providers)
  const bot = group ? undefined : members[0]
  const provider = providers.find(p => p.id === bot?.model.providerId)
  const model = provider && bot && resolveModelId(provider, bot.model.modelId)
  if (!members.length) return null
  const current = bot ? [routeLabel(bot.model, providers), bot.model.effort && effortLabels[bot.model.effort], bot.model.speed && speedLabels[bot.model.speed]].filter(Boolean).join(' · ') : ''
  return <>
    <button type="button" aria-haspopup="dialog" aria-expanded={!!open}
      aria-label={bot ? `Choose model for ${bot.name}. Current: ${current}` : 'Choose a group member’s model'}
      title={bot ? `${bot.name} · ${current}` : 'Choose which bot to change'}
      onClick={e => setOpen({ anchor: window.innerWidth > 700 ? e.currentTarget.getBoundingClientRect() : undefined })}
      className="no-drag inline-flex h-8 min-w-0 max-w-[min(34vw,19rem)] items-center gap-1.5 rounded-control border border-line-soft bg-pane px-2 text-[12px] font-medium text-fg-2 hover:border-line-strong hover:bg-hover hover:text-fg focus-visible:outline-2 focus-visible:outline-accent">
      <Cpu size={14} className="shrink-0" aria-hidden="true" />
      <span className="truncate">{group ? 'Bot models' : model === 'default' ? provider!.label + ' default' : model || 'Choose model'}</span>
      {bot?.model.effort && <span className="hidden shrink-0 border-l border-line-soft pl-1.5 text-xs text-fg-3 lg:inline">{effortLabels[bot.model.effort]}</span>}
      <ChevronDown size={12} className="shrink-0" aria-hidden="true" />
    </button>
    {open && <BotModelDialog members={members} group={group} anchor={open.anchor} onClose={() => setOpen(null)} />}
  </>
}

export function BotModelDialog({ members, group = false, anchor, onClose }: { members: Bot[]; group?: boolean; anchor?: DOMRect; onClose: () => void }) {
  const [target, setTarget] = useState('')
  const [saving, setSaving] = useState(false)
  const locked = useRef(false)
  const bot = group ? members.find(member => member.id === target) : members[0]
  const close = () => { if (!locked.current) onClose() }
  const description = bot ? `Applies to future replies from ${bot.name} wherever you use this bot.` : 'Choose the group member whose model you want to change.'
  const content = <>
    {group && <Field label="Group member"><Select aria-label="Group member" value={bot?.id ?? ''} disabled={saving}
      onChange={e => setTarget(e.target.value)}>
      <option value="">Choose a bot…</option>
      {members.map(member => <option key={member.id} value={member.id}>{member.name} (@{member.handle})</option>)}
    </Select></Field>}
    {bot && <div className={group ? 'mt-4' : undefined}>
      <BotModelForm key={bot.id} bot={bot} saving={saving} onSaving={value => { locked.current = value; setSaving(value) }} onClose={onClose} />
    </div>}
  </>
  return anchor ? <AnchoredPicker anchor={anchor} description={description} onClose={close}>{content}</AnchoredPicker> :
    <Dialog title="Choose a model" onClose={close} width={470} description={description}>{content}</Dialog>
}

function AnchoredPicker({ anchor, description, onClose, children }: { anchor: DOMRect; description: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  useFocusTrap(panel)
  useEffect(() => {
    // The floating layer hides its first render while measuring the anchor.
    const frame = requestAnimationFrame(() => {
      if (!panel.current || panel.current.contains(document.activeElement)) return
      const target = panel.current.querySelector<HTMLElement>('[aria-label="Group member"]')
        ?? panel.current.querySelector<HTMLElement>('[data-autofocus]')
        ?? panel.current.querySelector<HTMLElement>('select, button') ?? panel.current
      target.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [])
  return <Floating anchor={anchor} placement="bottom-end" onClose={onClose}>
    <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId} tabIndex={-1}
      className="scroll-y max-h-[calc(100dvh-72px)] w-[min(390px,calc(100vw-24px))] space-y-3 overflow-y-auto rounded-xl border border-line-strong bg-elevated p-4 text-fg shadow-pop">
      <div className="flex items-start justify-between gap-3"><div>
        <h2 id={titleId} className="text-[15px] font-semibold">Choose a model</h2>
        <p id={descriptionId} className="mt-1 text-xs text-fg-3">{description}</p>
      </div><button type="button" aria-label="Close" onClick={onClose} className="flex size-7 shrink-0 items-center justify-center rounded-control text-fg-3 hover:bg-hover"><X size={15} /></button></div>
      {children}
    </div>
  </Floating>
}

function BotModelForm({ bot, saving, onSaving, onClose }: { bot: Bot; saving: boolean; onSaving: (value: boolean) => void; onClose: () => void }) {
  const providers = useData(s => s.providers)
  const tests = useData(s => s.providerTests)
  const workspaceDefault = useData(s => s.settings?.defaultModel)
  const enabled = providers.filter(p => p.enabled)
  const [route, setRoute] = useState<ModelRoute>(() => bot.model.providerId ? bot.model : { providerId: enabled.length === 1 ? enabled[0]!.id : '', modelId: '' })
  const provider = enabled.find(p => p.id === route.providerId)
  const defaultProvider = enabled.find(p => p.id === workspaceDefault?.providerId)
  const settings = () => { onClose(); openSettings('providers') }
  return <div className="space-y-3">
    <div className="space-y-1 rounded-control bg-sunken px-3 py-2 text-xs text-fg-2">
      <p><span className="text-fg-3">Current model</span> · {routeLabel(bot.model, providers)}</p>
      {workspaceDefault && defaultProvider && <p><span className="text-fg-3">Workspace default</span> · {routeLabel(workspaceDefault, providers)}</p>}
    </div>
    {enabled.length ? <>
      <Field label="Provider" aside={provider ? <BillingBadge route={billingFor(provider, tests[provider.id]?.billing)} /> : undefined}>
        <Select aria-label="Provider" value={route.providerId} disabled={saving} onChange={e => setRoute({ providerId: e.target.value, modelId: '' })}>
          <option value="">Choose a provider…</option>
          {route.providerId && !provider && <option value={route.providerId} disabled>{providers.find(p => p.id === route.providerId)?.label ?? 'Previous provider'} (unavailable)</option>}
          {enabled.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </Select>
      </Field>
      {provider && <ProviderModelChoices key={provider.id + ':' + provider.updatedAt} provider={provider} bot={bot} route={route} onRoute={setRoute}
        saving={saving} onSaving={onSaving} onClose={onClose} />}
    </> : <p className="text-ui text-fg-2">Add or enable a provider to choose a model for this bot.</p>}
    <button type="button" disabled={saving} onClick={settings} className="text-xs font-medium text-accent-fg underline underline-offset-2">Manage model providers</button>
  </div>
}

export function visibleModels(models: ModelInfo[], query: string, expanded: boolean, selectedId: string): ModelInfo[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length) return models.filter(model => terms.every(term => (model.label + ' ' + model.id).toLowerCase().includes(term)))
  if (expanded) return models
  return models.filter((model, i) => i < QUICK_MODELS || model.id === selectedId)
}

function ProviderModelChoices({ provider, bot, route, onRoute, saving, onSaving, onClose }: {
  provider: ProviderConfig; bot: Bot; route: ModelRoute; onRoute: (route: ModelRoute) => void
  saving: boolean; onSaving: (value: boolean) => void; onClose: () => void
}) {
  const { data, loading, error, reload } = useAsync(() => invoke('providers:models', { id: provider.id }), [provider.id])
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [custom, setCustom] = useState(false)
  const [saveError, setSaveError] = useState('')
  const radioGroup = useId()
  const pending = useRef(false)
  const models = data ?? []
  const effective = resolveModelId(provider, route.modelId)
  const selected = models.find(model => model.id === effective)
  const legacyEffort = !loading && !bot.model.preferencesVersion && bot.model.providerId === route.providerId
    && bot.model.modelId === route.modelId && route.effort && bot.model.effort === route.effort
    && !selected?.effortLevels?.includes(route.effort) ? route.effort : undefined
  const offered = visibleModels(models, query, expanded, route.modelId)
  const providerDefault = resolveModelId(provider, '')
  const mode = route.modelId && !models.some(model => model.id === route.modelId) ? route.modelId : ''
  const changeModel = (id: string) => {
    setSaveError('')
    if (id !== route.modelId) onRoute({ providerId: provider.id, modelId: id })
  }
  const save = async () => {
    if (!effective || pending.current) return
    if (legacyEffort) {
      if (route.speed === bot.model.speed) onClose()
      else setSaveError('Reset the saved effort or select an available effort before changing speed.')
      return
    }
    pending.current = true
    onSaving(true)
    setSaveError('')
    try {
      const model: ModelRoute = { providerId: provider.id, modelId: route.modelId.trim() }
      if (route.effort && selected?.effortLevels?.includes(route.effort)) model.effort = route.effort
      if (route.speed && selected?.speedTiers?.includes(route.speed)) model.speed = route.speed
      if (await updateBot(bot.id, { model })) onClose()
      else setSaveError('Could not save this model. Your draft and selection are still here.')
    } finally { pending.current = false; onSaving(false) }
  }
  function choice(id: string, label: string, detail?: string, disabled = false) {
    const active = !custom && route.modelId === id
    return <label key={id} className={'flex cursor-pointer items-center gap-2.5 rounded-control px-3 py-2 text-sm ' +
      (disabled ? 'cursor-default opacity-55' : active ? 'bg-active text-fg' : 'text-fg-2 hover:bg-hover')}>
      <input type="radio" name={radioGroup} aria-label={label} checked={active} disabled={disabled || saving} className="accent-current"
        onChange={() => { setCustom(false); changeModel(id) }} />
      <span className="min-w-0 flex-1"><span className="block break-words font-medium">{label}</span>
        {detail && <span className="block break-all text-xs text-fg-3">{detail}</span>}</span>
      {active && <Check size={14} aria-hidden="true" />}
    </label>
  }
  return <div className="space-y-3">
    <label className="relative block"><span className="sr-only">Search models</span>
      <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-fg-3" aria-hidden="true" />
      <TextInput data-autofocus aria-label="Search models" type="search" value={query} placeholder={'Search models in ' + provider.label} disabled={saving} onChange={e => setQuery(e.target.value)} className="pl-8" />
    </label>
    <fieldset disabled={saving} className="space-y-1">
      <legend className="sr-only">Model</legend>
      <div className="scroll-y max-h-[min(29vh,16rem)] overflow-y-auto rounded-lg border border-line-soft p-1">
        {!query.trim() && choice('', 'Provider default', providerDefault === 'default' ? 'Use the provider’s configured model' : providerDefault || 'No default configured', !providerDefault)}
        {offered.map(model => choice(model.id, model.label, model.label === model.id ? undefined : model.id))}
        {mode && !custom && !query.trim() && !loading && choice(mode, mode, 'Saved model ID')}
        {loading && <p role="status" className="p-2 text-xs text-fg-3">Loading models…</p>}
        {query.trim() && !loading && !offered.length && <p role="status" className="p-2 text-xs text-fg-3">No models match this search.</p>}
      </div>
      {!query.trim() && (expanded || offered.length < models.length) && <button type="button" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)} className="rounded-control px-2 py-1 text-xs font-medium text-accent-fg hover:bg-hover">{expanded ? 'Show fewer models' : `More models (${models.length - offered.length})`}</button>}
    </fieldset>
    {error && <p role="alert" className="text-xs text-fg-2">Could not load the provider’s model list. <button type="button" className="underline" disabled={saving} onClick={reload}>Retry</button></p>}
    {custom && <Field label="Model ID"><TextInput aria-label="Model ID" value={route.modelId} disabled={saving} onChange={e => changeModel(e.target.value)} placeholder="Exact ID from your provider" /></Field>}
    {legacyEffort && <div className="rounded-control border border-line-soft p-2 text-xs text-fg-2">
      <p>Previously saved effort: {effortLabels[legacyEffort]}. Your provider handles this older setting.</p>
      <button type="button" disabled={saving} onClick={() => { setSaveError(''); onRoute({ ...route, effort: undefined }) }}
        className="mt-1 text-accent-fg underline">Reset saved effort</button>
    </div>}
    {!!selected?.effortLevels?.length && <Field label="Reasoning effort"><Select aria-label="Reasoning effort" disabled={saving} value={route.effort && selected.effortLevels.includes(route.effort) ? route.effort : ''}
      onChange={e => onRoute({ ...route, effort: e.target.value as ModelRoute['effort'] || undefined })}>
      <option value="">Provider default</option>{selected.effortLevels.map(value => <option key={value} value={value}>{effortLabels[value]}</option>)}
    </Select></Field>}
    {!!selected?.speedTiers?.length && <Field label="Speed"><Select aria-label="Speed" disabled={saving} value={route.speed && selected.speedTiers.includes(route.speed) ? route.speed : ''} onChange={e => onRoute({ ...route, speed: e.target.value as ModelRoute['speed'] || undefined })}>
      <option value="">Provider default</option>{selected.speedTiers.map(value => <option key={value} value={value}>{speedLabels[value]}</option>)}
    </Select></Field>}
    {saveError && <p role="alert" className="text-xs text-danger-fg">{saveError}</p>}
    <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
      {!custom && <button type="button" disabled={saving} onClick={() => { setCustom(true); setQuery('') }} className="mr-auto text-xs font-medium text-accent-fg hover:underline">Enter a model ID</button>}
      <Button variant="primary" size="sm" disabled={saving || !effective || (custom && !route.modelId.trim()) || (loading && !custom)} onClick={() => void save()}>{saving ? 'Saving…' : 'Use this model'}</Button>
    </div>
  </div>
}
