import { useState } from 'react'
import { activePermissionPreset, PERMISSION_PRESETS, PERMISSION_PRESET_LABELS, type PermissionPreset } from '@shared/permission-presets'
import { invoke } from '../../lib/bridge'
import { reportError } from '../../store/actions'
import { useData } from '../../store/data'
import { Select } from '../ui/Field'

const hints: Record<PermissionPreset, string> = {
  configured: 'Each tool follows its saved permission and workspace rules.',
  review: 'File changes, commands, delegation and connected tools ask first, including inside the workspace.',
  explore: 'Bots can read files and public web pages, and discuss them in chat. File changes, commands, delegation and connected tools are blocked.'
}

export function PermissionPresetPicker({ botId }: { botId?: string }) {
  const settings = useData(s => s.settings)
  const [saving, setSaving] = useState(false)
  if (!settings) return null
  const global = settings.permissionPreset ?? 'configured'
  const selection = botId ? settings.botPermissionPresets?.[botId] ?? '' : global
  const active = activePermissionPreset(settings, botId)
  const label = botId ? 'Bot permission mode' : 'Workspace permission mode'
  async function change(value: string) {
    setSaving(true)
    try {
      const saved = await invoke('tools:set-preset', { botId, preset: value ? value as PermissionPreset : null })
      useData.setState({ settings: saved })
    } catch (err) { reportError(err, "Couldn't change the permission mode.") }
    finally { setSaving(false) }
  }
  return <section aria-label={label} className="mb-4 rounded-xl border border-line bg-sunken p-3.5">
    <label className="flex flex-wrap items-center justify-between gap-2.5 text-ui font-semibold">
      {label}
      <Select className="max-w-full sm:max-w-[230px]" aria-label={label} value={selection} disabled={saving} onChange={e => void change(e.target.value)}>
        {botId && <option value="">Use workspace mode</option>}
        {PERMISSION_PRESETS.map(mode => <option key={mode} value={mode}
          disabled={!!botId && PERMISSION_PRESETS.indexOf(mode) < PERMISSION_PRESETS.indexOf(global)}>
          {PERMISSION_PRESET_LABELS[mode]}
        </option>)}
      </Select>
    </label>
    <p aria-live="polite" className="mt-2 text-[12.5px] leading-snug text-fg-2">
      {botId && <strong className="font-semibold">{PERMISSION_PRESET_LABELS[active]}. </strong>}{hints[active]}
    </p>
    <p className="mt-1 text-[12px] text-fg-3">{botId ? 'This bot follows the stricter of its mode and the workspace mode.' : 'This limit applies to every bot.'} Individual tool settings are kept.</p>
  </section>
}
