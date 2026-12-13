import { useEffect, useState } from 'react'
import type { VoiceBridge, VoiceLanguage } from '@shared/voice'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, Select } from '../ui/Field'
import { SettingRow, Segmented, Toggle } from '../ui/Toggle'

export interface VoiceOptions {
  locale: string
  shortcut: 'Ctrl+Space' | 'F8'
  autoSend: boolean
  readAloud: boolean
}

const STORAGE_KEY = 'fai.voice.preferences'

export function getOptions(): VoiceOptions | null {
  try {
    const options = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (typeof options?.locale === 'string' && ['F8', 'Ctrl+Space'].includes(options.shortcut) &&
        typeof options.autoSend === 'boolean' && typeof options.readAloud === 'boolean') return options
  } catch { /* Remain off when preferences are unavailable. */ }
  return null
}

export function VoiceSettings({ api, current, close, apply }: {
  api: VoiceBridge
  current: VoiceOptions | null
  close: () => void
  apply: (options: VoiceOptions | null) => void
}) {
  const [languages, setLanguages] = useState<VoiceLanguage[]>()
  const [locale, setLocale] = useState(current?.locale)
  const [shortcut, setShortcut] = useState<VoiceOptions['shortcut']>(current?.shortcut ?? 'Ctrl+Space')
  const [readAloud, setReadAloud] = useState(current?.readAloud ?? true)
  const [autoSend, setAutoSend] = useState(current?.autoSend ?? false)
  const [failed, setFailed] = useState(false)
  const selected = languages?.find(item => item.locale === locale)

  useEffect(() => {
    let closed = false
    void api.languages().then(items => {
      if (closed) return
      setLanguages(items)
      if (!current) setLocale(items.find(item => item.locale === navigator.language)?.locale ?? items[0]?.locale)
    }, () => { if (!closed) setFailed(true) })
    return () => { closed = true; void api.cancel().catch(() => {}) }
  }, [api, current])

  function save(value: VoiceOptions | null) {
    try {
      if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
      else localStorage.removeItem(STORAGE_KEY)
    } catch { /* Preferences still work for this chat. */ }
    apply(value)
    close()
  }

  return <Dialog title="Talk to fai" width={455} onClose={close}
    description="Hold the microphone or your shortcut in this chat. Wait for Listening, speak, then let go. Press Esc to cancel."
    footer={<>
      {current && <Button variant="danger-ghost" className="mr-auto" onClick={() => save(null)}>Turn off voice</Button>}
      <Button variant="ghost" onClick={close}>Cancel</Button>
      <Button variant="primary" disabled={!selected} onClick={() => selected && save({
        locale: selected.locale, shortcut, autoSend, readAloud: selected.canSpeak && readAloud
      })}>{current ? 'Save' : 'Enable voice'}</Button>
    </>}>
    <SettingRow title="Hold to talk">
      <Segmented label="Voice shortcut" value={shortcut} onChange={setShortcut}
        options={[{ value: 'Ctrl+Space', label: 'Ctrl+Space' }, { value: 'F8', label: 'F8' }]} />
    </SettingRow>
    {languages?.length ? <Field label="Windows speech language"
      hint={!selected ? 'Your saved speech language is no longer available. Choose another language to continue.' : undefined}>
      <Select value={selected?.locale ?? ''} onChange={event => setLocale(event.target.value)}>
        {!selected && <option value="" disabled>Choose a speech language</option>}
        {languages.map(item => <option key={item.locale} value={item.locale}>{item.label}</option>)}
      </Select>
    </Field> : <p role="status" className="my-2 text-ui text-fg-2">
      {failed ? 'Windows speech could not start. Check that Windows PowerShell and desktop speech are available.'
        : languages ? 'No desktop speech language found. Check Windows Settings → Time & language → Speech.'
          : 'Checking Windows speech…'}
    </p>}
    <SettingRow title="Send on release" description={autoSend
      ? 'Send straight to fai. Unclear speech still opens for review.'
      : 'Review and edit each message before sending.'}>
      <Toggle label="Send on release" checked={autoSend} onChange={setAutoSend} />
    </SettingRow>
    <SettingRow title="Read replies aloud" description={selected && !selected.canSpeak
      ? 'Windows has no matching desktop voice for this language.'
      : 'People nearby may hear the answer. Switch this off for private chats.'}>
      <Toggle label="Read replies aloud" disabled={!selected?.canSpeak} checked={!!selected?.canSpeak && readAloud} onChange={setReadAloud} />
    </SettingRow>
    <p className="rounded-control bg-sunken p-3 text-[12.5px] leading-relaxed text-fg-2">
      Windows processes audio on this device. faibots saves no recording. Sent text goes into this chat and to your chosen model.
    </p>
  </Dialog>
}
