import { useEffect, useRef, useState } from 'react'
import type { Bot, Project, ProviderConfig } from '@shared/domain'
import type { Meeting, MeetingInput } from '@shared/meetings'
import { directModelIssue, isDirectModelProvider } from '@shared/provider-capabilities'
import { resolveModelId } from '@shared/provider-catalog'
import { invoke, on, errorMessage } from '../../lib/bridge'
import { distinctNames, projectNames } from '../../lib/distinct-names'
import { formatFull } from '../../lib/format'
import { useData } from '../../store/data'
import { openSettings, confirmDialog, navigate } from '../../store/ui'
import { Button } from '../ui/Button'
import { captureAudio } from './capture'

type CaptureDevice = Awaited<ReturnType<typeof captureAudio>>
type CaptureOperation = {
  generation: number
  controller: AbortController
  id?: string
  device?: CaptureDevice
  ready: Promise<CaptureDevice | null>
  interrupted: boolean
  finishing?: Promise<void>
}

export function MeetingsTab({ bot }: { bot: Bot }) {
  const [meetings, setMeetings] = useState<Meeting[]>([]), [selected, setSelected] = useState('')
  const [title, setTitle] = useState('Meeting notes'), [input, setInput] = useState<MeetingInput>('microphone')
  const [consent, setConsent] = useState(false), [error, setError] = useState(''), [pending, setPending] = useState(false)
  const [providers, setProviders] = useState<ProviderConfig[]>([]), [providerId, setProvider] = useState(''), [model, setModel] = useState('')
  const [summaryProviderId, setSummaryProvider] = useState(''), [summaryModel, setSummaryModel] = useState('')
  const [transcript, setTranscript] = useState(''), [summary, setSummary] = useState('')
  const capture = useRef<CaptureOperation | null>(null)
  const [captureState, setCaptureState] = useState<'starting' | 'recording' | null>(null)
  const generation = useRef(0)
  const latestRead = useRef(0)
  const mounted = useRef(true)
  const reload = async () => {
    const current = generation.current
    const request = ++latestRead.current
    const rows = await invoke('meetings:list', { botId: bot.id })
    if (mounted.current && current === generation.current && request === latestRead.current) setMeetings(rows)
  }
  const run = async (action: () => Promise<unknown>) => {
    const current = generation.current
    const isCurrent = () => mounted.current && current === generation.current
    setPending(true); setError('')
    try { await action(); if (isCurrent()) await reload() } catch (e) { if (isCurrent()) setError(errorMessage(e)) }
    finally { if (isCurrent()) setPending(false) }
  }
  const finish = (current: CaptureOperation, interrupted: boolean): Promise<void> => {
    current.interrupted ||= interrupted || !current.device
    if (current.interrupted) current.controller.abort()
    if (current.finishing) return current.finishing
    const isCurrent = () => mounted.current && current.generation === generation.current
    if (capture.current === current) capture.current = null
    if (isCurrent()) setCaptureState(null)
    current.finishing = (async () => {
      // Startup may still be waiting for the backend record or a permission prompt.
      const device = await current.ready.catch(() => null)
      try { await device?.stop() } catch (e) { current.interrupted = true; if (isCurrent()) setError(errorMessage(e)) }
      if (current.id) await invoke('meetings:stop', { id: current.id, interrupted: current.interrupted })
      if (isCurrent()) await reload()
    })()
    return current.finishing
  }
  const stop = (interrupted = false) => capture.current ? finish(capture.current, interrupted) : Promise.resolve()
  useEffect(() => {
    mounted.current = true
    let active = true
    const isCurrent = () => mounted.current && active
    void reload().catch(e => { if (isCurrent()) setError(errorMessage(e)) })
    const loadProviders = () => { void invoke('providers:list', undefined).then(rows => { if (isCurrent()) setProviders(rows) }).catch(e => { if (isCurrent()) setError(errorMessage(e)) }) }
    loadProviders()
    const offProviders = on('providers:changed', loadProviders)
    const off = on('meetings:changed', event => { if (event.botId === bot.id) void reload().catch(() => {}) })
    return () => { active = false; mounted.current = false; generation.current++; off(); offProviders(); void stop(true).catch(() => {}) }
  }, [bot.id])
  const meeting = meetings.find(m => m.id === selected)
  const titles = distinctNames(meetings, m => m.title + ' · ' + formatFull(m.createdAt))
  const revision = meeting?.transcripts.at(-1)
  const summaryRoute = summaryProviderId ? { providerId: summaryProviderId, modelId: summaryModel.trim() } : { providerId: bot.model.providerId, modelId: bot.model.modelId }
  const summaryProvider = providers.find(p => p.id === summaryRoute.providerId)
  const summaryIssue = directModelIssue(summaryProvider, summaryRoute.modelId)
  const summaryModelId = summaryProvider ? resolveModelId(summaryProvider, summaryRoute.modelId) : ''
  useEffect(() => { setTranscript(revision?.text ?? ''); setSummary(meeting?.summary ?? '') }, [meeting?.id, revision?.revision, meeting?.summary])
  const active = meeting && ['recording', 'transcribing', 'summarizing'].includes(meeting.state)
  const begin = () => {
    if (capture.current || !consent) return Promise.resolve()
    setConsent(false)
    const current: CaptureOperation = { generation: ++generation.current, controller: new AbortController(), ready: Promise.resolve(null), interrupted: false }
    capture.current = current
    setCaptureState('starting')
    return run(async () => {
      current.ready = (async () => {
        const record = await invoke('meetings:start', { botId: bot.id, title, input, consent, mimeType: 'audio/webm;codecs=opus' })
        current.id = record.id
        if (!mounted.current || current.generation !== generation.current) current.controller.abort()
        if (current.controller.signal.aborted) throw new DOMException('Recording was cancelled.', 'AbortError')
        setSelected(record.id)
        current.device = await captureAudio(input, async (bytes, sequence) => { await invoke('meetings:append', { id: record.id, sequence, bytes }) },
          () => { void finish(current, true).catch(e => { if (mounted.current && current.generation === generation.current) setError(errorMessage(e)) }) }, current.controller.signal)
        return current.device
      })()
      try {
        await current.ready
        if (current.controller.signal.aborted || !mounted.current || current.generation !== generation.current) await finish(current, true)
        else setCaptureState('recording')
      } catch (e) {
        const cancelled = current.controller.signal.aborted
        await finish(current, true)
        if (!cancelled) throw e
      }
    })
  }
  return <div className="space-y-4 p-4 text-ui">
    <h3 className="font-semibold">Meetings</h3>
    <p className="text-xs text-fg-3">Audio stays on this computer until you choose Transcribe. Leaving this tab stops recording. Limit: 25 MB per recording.</p>
    {error && <p role="alert" className="text-danger-fg">{error}</p>}
    <label className="block">Title<input className="mt-1 w-full rounded border border-line bg-pane p-2" value={title} maxLength={120} disabled={!!captureState} onChange={e => { setTitle(e.target.value); setConsent(false) }} /></label>
    <label className="block">Audio source<select className="mt-1 w-full rounded bg-pane p-2" value={input} disabled={!!captureState} onChange={e => { setInput(e.target.value as MeetingInput); setConsent(false) }}>
      <option value="microphone">Microphone</option><option value="computer">Computer audio</option><option value="both">Microphone and computer audio</option>
    </select></label>
    <label className="flex gap-2 text-xs"><input type="checkbox" disabled={!!captureState} checked={consent} onChange={e => setConsent(e.target.checked)} />Everyone has agreed to this recording.</label>
    <Button disabled={!consent || pending || !!captureState || meetings.some(m => m.state === 'recording')} onClick={() => void begin()}>Start recording</Button>
    {captureState && <div role="status" className="rounded border border-danger p-2">{captureState === 'starting' ? 'Waiting for recording permission…' : 'Recording audio…'} <Button onClick={() => void run(() => stop())}>{captureState === 'starting' ? 'Cancel recording' : 'Stop recording'}</Button></div>}
    <label className="block">Saved recordings<select aria-label="Saved recordings" className="mt-1 w-full rounded bg-pane p-2" value={selected} onChange={e => setSelected(e.target.value)}>
      <option value="">Select a recording</option>{meetings.map(m => <option key={m.id} value={m.id} dir="auto">{titles.get(m.id)} · {m.state}</option>)}
    </select></label>
    {meeting && <div className="space-y-3 border-t border-line pt-3">
      <p className="text-xs text-fg-3">{meeting.state} · {meeting.input === 'both' ? 'Microphone and computer audio' : meeting.input === 'computer' ? 'Computer audio' : 'Microphone'} · {(meeting.bytes / 1024 / 1024).toFixed(2)} MB saved{meeting.error ? ` · ${meeting.error}` : ''}</p>
      {(meeting.state === 'transcribing' || meeting.state === 'summarizing') && <Button onClick={() => void run(() => invoke('meetings:cancel', { id: meeting.id }))}>Cancel processing</Button>}
      <label className="block">Transcription provider<select className="mt-1 w-full rounded bg-pane p-2" value={providerId} onChange={e => setProvider(e.target.value)}>
        <option value="">Choose a provider</option>{providers.filter(p => p.enabled && ['openai', 'openai-compatible'].includes(p.kind)).map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select></label>
      <input aria-label="Transcription model" className="w-full rounded border border-line bg-pane p-2" placeholder="Transcription model name" value={model} onChange={e => setModel(e.target.value)} />
      <p className="text-xs text-fg-3">Use a provider with an audio transcription endpoint, including a local server. Audio is sent only when you confirm below.</p>
      <Button disabled={!!active || pending || !providerId || !model.trim() || !meeting.bytes} onClick={() => void run(async () => {
        const p = providers.find(p => p.id === providerId)!
        if (await confirmDialog({ title: 'Send recording for transcription?', body: `Send this audio to ${p.label} (${p.baseUrl || 'https://api.openai.com/v1'}) using ${model}? Provider charges may apply.`, confirmLabel: 'Transcribe' }))
          await invoke('meetings:transcribe', { id: meeting.id, providerId, model, consent: true })
      })}>Transcribe</Button>
      <label className="block">Transcript {revision ? `(revision ${revision.revision})` : ''}<textarea className="mt-1 min-h-32 w-full rounded border border-line bg-pane p-2" disabled={!!active || pending} value={transcript} maxLength={200000} onChange={e => setTranscript(e.target.value)} /></label>
      <Button disabled={!!active || pending || !transcript.trim() || transcript === revision?.text} onClick={() => void run(() => invoke('meetings:transcript', { id: meeting.id, text: transcript }))}>Save transcript revision</Button>
      <label className="block">Summary provider<select className="mt-1 w-full rounded bg-pane p-2" aria-label="Summary provider" disabled={!!active || pending} value={summaryProviderId} onChange={e => { setSummaryProvider(e.target.value); setSummaryModel('') }}>
        <option value="">Use {bot.name}'s chat model</option>{summaryProviderId && !providers.some(p => p.id === summaryProviderId) && <option value={summaryProviderId}>Provider removed — choose another</option>}
        {providers.filter(isDirectModelProvider).map(p => <option key={p.id} value={p.id} disabled={!p.enabled}>{p.label}{p.enabled ? '' : ' (turned off)'}</option>)}
      </select></label>
      {summaryProviderId && <label className="block">Summary model<input className="mt-1 w-full rounded border border-line bg-pane p-2" aria-label="Summary model" disabled={!!active || pending} value={summaryModel} maxLength={200} placeholder={summaryProvider?.defaultModelId ? `Provider default (${summaryProvider.defaultModelId})` : 'Model name'} onChange={e => setSummaryModel(e.target.value)} /></label>}
      <p className="text-xs text-fg-3">This selection is only for this summary. {bot.name}'s chat model stays unchanged. You can also write and review a summary below.</p>
      {summaryIssue ? <div role="status" className="space-y-2 rounded border border-line-soft p-2 text-xs"><p>{summaryIssue} Choose a direct provider above, or write the summary below.</p><Button size="sm" onClick={() => openSettings('providers')}>Models & providers</Button></div> : <p className="text-xs text-fg-3">Summary uses {summaryProvider?.label} · {summaryModelId}.</p>}
      <Button disabled={!!active || pending || !revision || transcript !== revision.text || !!summaryIssue} onClick={() => void run(async () => {
        if (await confirmDialog({ title: 'Draft a summary?', body: `Send only this saved transcript to ${summaryProvider!.label} using ${summaryModelId}? This does not change ${bot.name}'s chat model. Provider charges may apply.`, confirmLabel: 'Draft summary' })) await invoke('meetings:summarize', { id: meeting.id, model: { ...summaryRoute, modelId: summaryModelId } })
      })}>Draft summary</Button>
      <label className="block">Summary to review<textarea className="mt-1 min-h-28 w-full rounded border border-line bg-pane p-2" disabled={!!active || pending} value={summary} maxLength={30000} onChange={e => setSummary(e.target.value)} /></label>
      <Button disabled={!!active || pending || !revision || transcript !== revision.text || !summary.trim()} onClick={() => void run(() => invoke('meetings:review', { id: meeting.id, summary, revision: revision!.revision }))}>Accept reviewed summary</Button>
      {!active && revision && meeting.reviewedRevision === revision.revision && transcript === revision.text && summary === meeting.summary
        ? <MeetingDestination key={meeting.id + ':' + revision.revision} meeting={meeting} title={titles.get(meeting.id)!}
            revision={revision.revision} pending={pending} run={run} />
        : <p className="text-xs text-fg-3">Accept the summary for this transcript to save a copy to a project.</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!!active || pending || !meeting.bytes} onClick={() => void run(async () => { if (await confirmDialog({ title: 'Delete recorded audio?', body: 'The transcript and reviewed Pages are kept.', confirmLabel: 'Delete audio', danger: true })) await invoke('meetings:delete-audio', { id: meeting.id }) })}>Delete audio</Button>
        <Button disabled={!!active || pending} onClick={() => void run(async () => { if (await confirmDialog({ title: 'Delete recording and transcript?', body: 'Projects keep any saved Pages and transcript copies in their Library.', confirmLabel: 'Delete', danger: true })) { await invoke('meetings:delete', { id: meeting.id }); setSelected('') } })}>Delete recording</Button>
      </div>
    </div>}
  </div>
}

/** Mounted only while the displayed recording and both edits match the saved review. */
function MeetingDestination({ meeting, title, revision, pending, run }: {
  meeting: Meeting
  title: string
  revision: number
  pending: boolean
  run: (action: () => Promise<unknown>) => Promise<void>
}) {
  const projects = useData(s => s.projects)
  const labels = projectNames(projects)
  const [choice, choose] = useState<Pick<Project, 'id' | 'name'>>()
  const [saved, setSaved] = useState<{ projectId: string; pageId: string }>()
  const target = projects.find(p => p.id === choice?.id && p.name === choice.name)
  useEffect(() => { if (!target) choose(undefined) }, [target])
  const save = async () => {
    if (!target || pending) return
    choose(undefined)
    const result = await invoke('meetings:save-project', {
      id: meeting.id, projectId: target.id, projectName: target.name, revision, summary: meeting.summary
    })
    setSaved({ projectId: target.id, pageId: result.pageId })
  }
  return <div className="space-y-2">
    <select aria-label="Destination project" className="w-full rounded bg-pane p-2" disabled={pending || !projects.length}
      value={target?.id ?? ''} onChange={e => { choose(projects.find(p => p.id === e.target.value)); setSaved(undefined) }}>
      <option value="">{projects.length ? 'Choose a project' : 'Create a project first'}</option>
      {projects.map(p => <option key={p.id} value={p.id} dir="auto">{labels.get(p.id)}</option>)}
    </select>
    {target && <div role="status" className="space-y-1.5 break-words rounded-inner border border-line-soft p-2.5 text-xs text-fg-2">
      <p className="font-medium text-fg"><bdi>{title}</bdi></p>
      <p>Save the summary and full transcript to <strong><bdi>{labels.get(target.id)}</bdi></strong> as a Page?</p>
      <p>New transcript copies are selected in the project Library. Both copies stay if you delete the recording.</p>
    </div>}
    <Button disabled={pending || !target} onClick={() => void run(save)}>Save reviewed Page to project</Button>
    {saved && labels.has(saved.projectId) && <div role="status" className="space-y-1 text-xs">
      <p>Saved to <bdi>{labels.get(saved.projectId)}</bdi>.</p>
      <Button size="sm" onClick={() => navigate({ kind: 'project', id: saved.projectId, pageId: saved.pageId })}>Open saved Page</Button>
    </div>}
  </div>
}
