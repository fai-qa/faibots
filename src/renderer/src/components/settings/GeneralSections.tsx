import { Copy, FolderOpen } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import type { AppSettings } from '@shared/domain'
import { invoke, isMockBridge } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { useData } from '../../store/data'
import { toast } from '../../store/ui'
import { reportError, saveSettings } from '../../store/actions'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { Field, Select, TextInput } from '../ui/Field'
import { Segmented, SettingRow, Toggle } from '../ui/Toggle'
import { ToolPermissionList } from '../details/ToolPermissionList'
import { AppUpdate } from './AppUpdate'
import { SpellingSettings } from './SpellingSettings'

function useSettings(): AppSettings | null {
  return useData((s) => s.settings)
}

/** Text setting that saves when you leave the field. */
function SettingText({
  value,
  onSave,
  ...rest
}: { value: string; onSave: (v: string) => void; mono?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return (
    <TextInput
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onSave(v)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      {...rest}
    />
  )
}

export function GeneralSection() {
  const s = useSettings()
  if (!s) return null
  return (
    <div className="max-w-[620px] space-y-6">
      <Field label="Your name" hint="Optional. Press Enter to save your display name on this device. Changing it turns off sharing.">
        <SettingText aria-label="Your name" value={s.userName} onSave={(userName) => void saveSettings({ userName, shareNameWithModels: false })} placeholder="Name or nickname" />
      </Field>

      <div className="divide-y divide-line-soft rounded-xl border border-line-soft px-4">
        <SettingRow title="Share my name with models" description="Include your name when a bot starts a reply. Changes apply to new turns. Replies in progress and previous sessions can still use the old name.">
          {/* A press that started on the previous name cannot opt the new name in after blur. */}
          <Toggle
            key={s.userName}
            label="Share my name with models"
            checked={s.shareNameWithModels === true}
            disabled={!s.userName.trim()}
            onChange={(enabled) => void saveSettings(enabled ? { userName: s.userName, shareNameWithModels: true } : { shareNameWithModels: false })}
          />
        </SettingRow>
        <SettingRow title="Notifications" description="Show a desktop notification when a bot finishes or is waiting for you. Each bot can turn this off.">
          <Toggle label="Notifications" checked={s.notifications.enabled} onChange={(enabled) => void saveSettings({ notifications: { ...s.notifications, enabled } })} />
        </SettingRow>
        <SettingRow title="Play a sound for approval requests" description="Reply notifications stay silent.">
          <Toggle
            label="Play a sound for approval requests"
            checked={s.notifications.sound}
            disabled={!s.notifications.enabled}
            onChange={(sound) => void saveSettings({ notifications: { ...s.notifications, sound } })}
          />
        </SettingRow>
      </div>

      {window.faiSpelling && <SpellingSettings />}
      <DefaultModelSettings />
    </div>
  )
}

export function DefaultModelSettings() {
  const route = useSettings()?.defaultModel
  const providers = useData((s) => s.providers)
  const chosen = providers.find((p) => p.id === route?.providerId)
  const listId = useId()
  const [lookup, setLookup] = useState<string>()
  const catalogKey = chosen && chosen.id + ':' + chosen.updatedAt
  return (
    <section aria-label="Default model for new bots" className="rounded-xl border border-line bg-sunken p-4">
      <h3 className="text-ui font-semibold text-fg">Default model for new bots</h3>
      <p className="mt-1 text-[12.5px] text-fg-3">New bots start with this model. Group routing and summaries also use it when supported.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field label="Provider">
          <Select aria-label="Default provider for new bots" value={route?.providerId ?? ''} onChange={(e) => {
            const p = providers.find((item) => item.id === e.target.value)
            void saveSettings({ defaultModel: p ? { providerId: p.id, modelId: p.defaultModelId } : null })
          }}>
            <option value="">Choose per bot</option>
            {route && !chosen && <option value={route.providerId} disabled>Unavailable provider</option>}
            {providers.map((p) => <option key={p.id} value={p.id} disabled={!p.enabled}>{p.label}{!p.enabled && ' (disabled)'}</option>)}
          </Select>
        </Field>
        <Field label="Model ID">
          <SettingText key={route?.providerId} aria-label="Default model ID for new bots" value={route?.modelId ?? ''} disabled={!chosen?.enabled} mono
            list={listId} onFocus={() => setLookup(catalogKey)}
            placeholder={chosen?.defaultModelId || 'Provider default'}
            onSave={(modelId) => route && void saveSettings({ defaultModel: { ...route, modelId: modelId.trim() } })} />
          {chosen?.enabled && lookup === catalogKey && <DefaultModelOptions key={catalogKey} id={listId} providerId={chosen.id} />}
        </Field>
      </div>
      {route && !chosen?.enabled && <p className="mt-2 text-xs text-warn-fg">The selected provider is unavailable. Choose an enabled provider for new bots.</p>}
    </section>
  )
}

function DefaultModelOptions({ id, providerId }: { id: string; providerId: string }) {
  const models = useAsync(() => invoke('providers:models', { id: providerId }), [providerId])
  return <datalist id={id}>{models.data?.map((model) => <option key={model.id} value={model.id}>{model.label}</option>)}</datalist>
}

export function PermissionsSection() {
  const s = useSettings()
  if (!s) return null
  return (
    <div className="max-w-[680px]">
      <p className="mb-4 text-[12.5px] text-fg-3">
        Approval requests appear in the chat where the bot is working.
      </p>
      <ToolPermissionList overrides={s.toolPermissions} />
    </div>
  )
}

export function AppearanceSection() {
  const s = useSettings()
  if (!s) return null
  return (
    <div className="max-w-[620px] divide-y divide-line-soft rounded-xl border border-line-soft px-4">
      <SettingRow title="Theme" description="Pick the light or dark look for faibots, or follow your system.">
        <Segmented
          label="Theme"
          value={s.theme}
          onChange={(theme) => void saveSettings({ theme })}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' }
          ]}
        />
      </SettingRow>
      <SettingRow title="Accent" description="Colour your messages in 1:1 chats with the bot's colour, or keep them black.">
        <Segmented
          label="Accent"
          value={s.botColorInChat ? 'bot' : 'black'}
          onChange={(v) => void saveSettings({ botColorInChat: v === 'bot' })}
          options={[
            { value: 'bot', label: 'Bot color' },
            { value: 'black', label: 'Black' }
          ]}
        />
      </SettingRow>
    </div>
  )
}

function BotFolder({ id }: { id: string }) {
  const { data, error, reload } = useAsync(() => invoke('bots:workspace', { id }), [id])
  async function copy() {
    try {
      const path = await invoke('bots:workspace', { id })
      if (path !== data) { reload(); return }
      await navigator.clipboard.writeText(path)
      toast('Folder path copied', 'success')
    } catch (err) { reportError(err, 'Could not copy the folder path.') }
  }
  return (
    <div className="flex items-start gap-2">
      <div role="status" dir="ltr" aria-label="Bot folder path"
        className="min-w-0 flex-1 select-text break-all rounded-lg bg-sunken p-2 font-mono text-xs text-fg-2">
        {error ?? data ?? 'Finding folder…'}
      </div>
      {error ? <Button onClick={reload}>Try again</Button>
        : <Button icon={Copy} disabled={!data} onClick={() => void copy()}>Copy path</Button>}
    </div>
  )
}

export function WorkspaceSection() {
  const s = useSettings()
  const bots = useData((state) => state.bots)
  const [chosen, setChosen] = useState('')
  const selected = bots.find(bot => bot.id === chosen) ?? bots.find(bot => bot.isPrimary) ?? bots[0]
  if (!s) return null
  const pct = Math.round(s.compactAt * 100)
  return (
    <div className="max-w-[620px] space-y-6">
      <Field label="Workspace folder" hint="Each bot has its own folder here. Choosing a different location leaves existing files in place. Permissions control when a bot asks before changing files.">
        <span className="flex gap-2">
          <SettingText aria-label="Workspace folder" value={s.workspaceRoot} onSave={(workspaceRoot) => workspaceRoot.trim() && void saveSettings({ workspaceRoot: workspaceRoot.trim() })} mono />
          <Button
            icon={FolderOpen}
            onClick={() =>
              void invoke('dialog:open-files', { title: 'Choose the workspace folder', directories: true }).then(
                (paths) => paths[0] && void saveSettings({ workspaceRoot: paths[0] }),
                (err: unknown) => reportError(err)
              )
            }
          >
            Choose…
          </Button>
        </span>
      </Field>
      {selected && <section aria-label="Bot files" className="space-y-2">
        <Field label="Find a bot’s folder">
          <Select aria-label="Choose a bot folder" value={selected.id} onChange={event => setChosen(event.target.value)}>
            {bots.map(bot => <option key={bot.id} value={bot.id}>{bot.name} (@{bot.handle})</option>)}
          </Select>
        </Field>
        <BotFolder key={JSON.stringify([s.workspaceRoot, selected.id])} id={selected.id} />
        <p className="text-[12.5px] text-fg-3">
          Paste the path into File Explorer. The folder appears when the bot first needs it. Renaming a bot keeps its folder.
        </p>
      </section>}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <span className="text-ui font-medium text-fg">Summarise long chats at</span>
          <span className="text-ui font-semibold tabular-nums text-fg">{pct}%</span>
        </div>
        <p className="mb-3 text-[12.5px] text-fg-3">
          When a chat fills this much of a model's context window, older messages are summarised so the bot keeps the thread. Claude Code and Codex manage this themselves.
        </p>
        <input
          type="range"
          min={50}
          max={90}
          step={5}
          value={pct}
          onChange={(e) => useData.setState({ settings: { ...s, compactAt: Number(e.target.value) / 100 } })}
          onPointerUp={(e) => void saveSettings({ compactAt: Number((e.target as HTMLInputElement).value) / 100 })}
          onKeyUp={(e) => void saveSettings({ compactAt: Number((e.target as HTMLInputElement).value) / 100 })}
          aria-label="Summarise long chats at"
          className="w-full accent-[var(--c-ink)]"
        />
      </div>
    </div>
  )
}

export function AboutSection() {
  const info = useData((s) => s.appInfo)
  if (!info) return null
  const text = `${info.name} ${info.version}\nOS: ${info.platform}\nData: ${info.dataDir}`
  return (
    <div className="max-w-[620px] space-y-5">
      <div className="flex items-center gap-3">
        <div>
          <div className="flex items-center gap-2 text-[15px] font-semibold text-fg">
            {info.name}
            {isMockBridge() && <Badge tone="warn">Preview with sample data</Badge>}
          </div>
          <div className="text-[12.5px] text-fg-3">Version {info.version}</div>
        </div>
      </div>
      <AppUpdate />
      <dl className="divide-y divide-line-soft rounded-xl border border-line-soft text-ui">
        <div className="flex gap-4 px-4 py-2.5">
          <dt className="w-24 shrink-0 text-fg-3">OS</dt>
          <dd className="selectable text-fg">{info.platform}</dd>
        </div>
        <div className="flex gap-4 px-4 py-2.5">
          <dt className="w-24 shrink-0 text-fg-3">Your data</dt>
          <dd className="selectable break-all font-mono text-[12px] text-fg">{info.dataDir}</dd>
        </div>
      </dl>
      <p className="text-[12.5px] text-fg-3">
        Your chats and settings stay on this computer. Prompts go to the model providers you add, and connected tools receive what they need to run.
      </p>
      <Button
        icon={Copy}
        onClick={() => void navigator.clipboard?.writeText(text).then(() => toast('Copied version info', 'success'))}
      >
        Copy version info
      </Button>
    </div>
  )
}
