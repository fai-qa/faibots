import { useEffect, useId, useRef, useState } from 'react'
import {
  MODEL_BYTES, type DownloadResult, type ModelProgress, type SpeechLanguage,
  type TranscriptionOptions, type VoiceBridge, type VoiceSetup, type WhisperModel
} from '@shared/voice'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, Select } from '../ui/Field'
import { SettingRow, Segmented, Toggle } from '../ui/Toggle'

export interface VoiceOptions extends TranscriptionOptions {
  shortcut: 'Ctrl+Space' | 'F8'
  autoSend: boolean
  readAloud: boolean
}

const STORAGE_KEY = 'fai.voice.preferences'
const megabytes = (bytes: number) => Math.ceil(bytes / 1_000_000) + ' MB'
const downloadErrors: Record<NonNullable<DownloadResult['error']>, string> = {
  network: 'Couldn’t download the model. Check your connection and retry.',
  disk: 'Check free space and write access to the data folder, then retry.',
  integrity: 'Model verification failed. Retry to download a fresh copy.',
  cancelled: 'Download cancelled. Voice settings are unchanged.'
}

export function getOptions(): VoiceOptions | null {
  try {
    const { engine, model, language, shortcut, autoSend, readAloud } = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (['local', 'openai'].includes(engine) && ['fast', 'accurate'].includes(model) && ['auto', 'en', 'ar'].includes(language) &&
        ['F8', 'Ctrl+Space'].includes(shortcut) && typeof autoSend === 'boolean' && typeof readAloud === 'boolean') {
      return { engine, model, language, shortcut, autoSend: engine === 'local' && autoSend, readAloud }
    }
  } catch { /* Old or unavailable preferences leave voice off. */ }
  return null
}

export function VoiceSettings({ api, current, close, apply }: {
  api: VoiceBridge
  current: VoiceOptions | null
  close: () => void
  apply: (options: VoiceOptions | null) => void
}) {
  const [engine, setEngine] = useState<VoiceOptions['engine']>(current?.engine ?? 'local')
  const [model, setModel] = useState<WhisperModel>(current?.model ?? 'fast')
  const [language, setLanguage] = useState<SpeechLanguage>(current?.language ?? 'auto')
  const [shortcut, setShortcut] = useState<VoiceOptions['shortcut']>(current?.shortcut ?? 'Ctrl+Space')
  const [readAloud, setReadAloud] = useState(current?.readAloud ?? true)
  const [autoSend, setAutoSend] = useState(current?.autoSend ?? false)
  const [setup, setSetup] = useState<VoiceSetup>()
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<ModelProgress>()
  const [retry, setRetry] = useState<WhisperModel>()
  const [savingKey, setSavingKey] = useState(false)
  const [enteredKey, setEnteredKey] = useState(false)
  const keyField = useRef<HTMLInputElement>(null)
  const keyId = useId()
  const mounted = useRef(false)
  const downloading = useRef<{ model: WhisperModel } | null>(null)
  const cloud = engine === 'openai'
  const needsModel = !cloud && setup && !setup.models[model]
  const ready = setup && (!cloud || (setup.secureStorage && (setup.openAIKey || enteredKey)))
  const percent = progress && Math.min(100, Math.round(progress.downloaded * 100 / (progress.total || MODEL_BYTES[model])))

  useEffect(() => {
    let closed = false
    let checking = true
    mounted.current = true
    void api.setup().then(result => {
      checking = false
      if (closed) return
      setSetup(result)
      if (!current && !result.models.fast && result.models.accurate) setModel('accurate')
    }, () => {
      checking = false
      if (!closed) setError('Couldn’t check voice settings. Close this window and try again.')
    })
    const unsubscribe = api.onProgress(event => {
      if (!closed && downloading.current?.model === event.model) setProgress(event)
    })
    return () => {
      closed = true
      mounted.current = false
      unsubscribe()
      if (checking || downloading.current) {
        downloading.current = null
        void api.cancelDownload().catch(() => {})
      }
    }
  }, [api])

  function remember(value: VoiceOptions | null) {
    try {
      if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
      else localStorage.removeItem(STORAGE_KEY)
    } catch { /* Preferences still work for this chat. */ }
    apply(value)
  }

  function cancelDownload() {
    if (!downloading.current) return
    downloading.current = null
    setProgress(undefined)
    setRetry(model)
    setError(downloadErrors.cancelled)
    void api.cancelDownload().catch(() => {})
  }

  async function changeKey(forget: boolean) {
    const field = keyField.current
    const value = forget ? '' : field?.value.trim()
    if (field) field.value = ''
    setEnteredKey(false)
    if (value === undefined || (!forget && !value)) return false
    setError('')
    setSavingKey(true)
    try {
      await api.setOpenAIKey(value)
      if (!mounted.current) return false
      if (forget) {
        setSetup(old => old && { ...old, openAIKey: false })
        if (current?.engine === 'openai') remember(null)
      }
      return true
    } catch {
      if (mounted.current) setError(forget ? 'Couldn’t remove the key. Try again.' : 'Couldn’t save the key. Check it and try again.')
      return false
    } finally { if (mounted.current) setSavingKey(false) }
  }

  async function save() {
    if (!ready || savingKey || downloading.current) return
    setError('')
    if (needsModel) {
      const request = { model }
      downloading.current = request
      setProgress({ model, downloaded: 0, total: MODEL_BYTES[model] })
      const result = await api.download(model).catch(() => ({ error: 'network' as const }))
      if (request !== downloading.current) return
      downloading.current = null
      setProgress(undefined)
      if (result.error) {
        setRetry(model)
        setError(downloadErrors[result.error])
        return
      }
    }
    if (cloud && enteredKey && !await changeKey(false)) return
    remember({ engine, model, language, shortcut, autoSend: !cloud && autoSend, readAloud })
    close()
  }

  return <Dialog title="Talk to fai" width={544} onClose={close}
    description="Hold the microphone or shortcut in this chat. Speak when Listening appears, then release. Press Esc to cancel."
    footer={<>
      {current && <Button size="sm" variant="danger-ghost" disabled={!!progress || savingKey} className="mr-auto"
        onClick={() => { remember(null); close() }}>Turn off voice</Button>}
      {progress ? <Button size="sm" onClick={cancelDownload}>Cancel download</Button> : <>
        <Button size="sm" variant="ghost" onClick={close}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!ready || savingKey} onClick={() => void save()}>
          {savingKey ? 'Saving…' : needsModel && retry === model ? 'Retry download' : current ? 'Save' : 'Enable voice'}
        </Button>
      </>}
    </>}>
    <fieldset disabled={!!progress || savingKey} className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-ui font-medium">Transcription</span>
        <Segmented label="Transcription" value={engine} onChange={value => {
          if (value === engine) return
          if (keyField.current) keyField.current.value = ''
          setEnteredKey(false)
          setEngine(value)
          if (setup) setError('')
        }} options={[{ value: 'local', label: 'Local Whisper' }, { value: 'openai', label: 'OpenAI' }]} />
      </div>
      {cloud && <p className="mb-3 rounded-control bg-sunken p-2.5 text-[12.5px] text-fg-2">
        OpenAI receives audio for transcription with gpt-transcribe each time you release. Separate API charges may apply even if you don’t send the message.
      </p>}
      <div className="grid gap-3 min-[560px]:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <Field label="Speech language">
          <Select aria-label="Speech language" value={language} onChange={event => setLanguage(event.target.value as SpeechLanguage)}>
            <option value="auto">Auto · mixed speech</option>
            <option value="en">English</option>
            <option value="ar">Arabic</option>
          </Select>
        </Field>
        {cloud ? setup && <div>
          <div className="mb-1.5 flex justify-between text-[12.5px] font-medium text-fg-2">
            <label htmlFor={keyId}>OpenAI API key</label>
            {setup.openAIKey && <button type="button" className="text-danger-fg hover:underline" onClick={() => void changeKey(true)}>Forget key</button>}
          </div>
          <input id={keyId} ref={keyField} aria-label="OpenAI API key" type="password" autoComplete="off" spellCheck={false} autoCapitalize="off"
            disabled={!setup.secureStorage} placeholder={setup.openAIKey ? 'Saved · enter a new key to replace' : 'Your own key, protected here'}
            className="h-8 w-full rounded-control border border-line-strong bg-pane px-2.5 text-ui text-fg focus:border-focus focus:outline-none focus:ring-2 focus:ring-focus/20 disabled:opacity-50"
            onInput={event => setEnteredKey(!!event.currentTarget.value.trim())} />
        </div> : <Field label="Whisper model">
          <Select aria-label="Whisper model" disabled={!setup} value={model} onChange={event => { setModel(event.target.value as WhisperModel); setError('') }}>
            <option value="fast">Faster · base</option>
            <option value="accurate">Higher accuracy · small</option>
          </Select>
        </Field>}
      </div>
      {!setup ? !error && <p className="mt-2 text-[12.5px] text-fg-2" role="status">Checking this device…</p>
        : cloud ? !setup.secureStorage && <p role="status" className="mt-2 text-[12.5px] text-warn-fg">Protected key storage is unavailable. Choose Local Whisper.</p>
        : <div className="mt-2 text-[12.5px] text-fg-2">
          {progress ? <div className="space-y-1">
            <p role="status">Downloading Whisper · {percent}% of {megabytes(MODEL_BYTES[model])}</p>
            <progress aria-label="Whisper download" className="block h-2 w-full accent-accent" max={100} value={percent} />
          </div> : <p role="status">{needsModel ? `${current ? 'Saving' : 'Enabling voice'} downloads this model once (${megabytes(MODEL_BYTES[model])}). It then works offline.` : 'Ready offline.'} Audio stays on this device.</p>}
          {!progress && <p className="mt-1">Both models are multilingual. For Arabic or mixed speech, try Higher accuracy and pause when switching languages.</p>}
        </div>}
      {error && <p role="alert" className="mt-2 text-[12.5px] text-danger-fg">{error}</p>}
      <div className="mt-1 [&>div]:py-2">
        <SettingRow title="Hold to talk">
          <Segmented label="Voice shortcut" value={shortcut} onChange={setShortcut}
            options={[{ value: 'Ctrl+Space', label: 'Ctrl+Space' }, { value: 'F8', label: 'F8' }]} />
        </SettingRow>
        <SettingRow title="Send on release" description={cloud ? 'Always review OpenAI transcripts before sending.'
          : autoSend ? 'Unclear speech still opens for review.' : 'Review and edit each message before sending.'}>
          <Toggle label="Send on release" disabled={cloud} checked={!cloud && autoSend} onChange={setAutoSend} />
        </SettingRow>
        <SettingRow title="Read replies aloud" description="People nearby may hear the answer.">
          <Toggle label="Read replies aloud" checked={readAloud} onChange={setReadAloud} />
        </SettingRow>
      </div>
    </fieldset>
    <p className="border-t border-line-soft pt-2 text-[12.5px] leading-relaxed text-fg-2">
      faibots saves no recording. Sent text goes to this chat and your chosen model.
    </p>
  </Dialog>
}
