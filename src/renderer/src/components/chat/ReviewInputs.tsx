import { useEffect, useRef, useState } from 'react'
import type { WorkBrief, WorkInputCheck, WorkInputWarning } from '@shared/work-brief'
import { errorMessage, invoke, on } from '../../lib/bridge'

export const inputWarning: Record<WorkInputWarning, string> = {
  'no-original': 'An older attachment has no original fingerprint. Check that you still have the right file.',
  unavailable: 'An input is missing, has changed or is no longer shared. Ask for a revision if you need it.',
  'mixed-projects': 'The inputs come from different projects. You can accept the result here, but you can’t save it to a single project.',
  'too-large': 'There is too much linked material to check at once. Review the files separately.'
}

export function reviewSummary(brief: WorkBrief) {
  const items = new Set(brief.evidenceIds)
  const original = items.delete(brief.userEntryId)
  const links = items.size ? `${items.size} other chat ${items.size === 1 ? 'item' : 'items'} linked`
    : original ? 'Only the original request is linked' : 'No chat items linked'
  const counts = brief.assignments
  if (!counts) return links
  if (!counts.total) return links + ' · No specialist assignments recorded'
  const open = counts.total - counts.answered - counts.failed
  return [links, `${counts.answered} of ${counts.total} specialist ${counts.total === 1 ? 'assignment' : 'assignments'} answered`,
    counts.failed && `${counts.failed} failed`, open && `${open} unresolved`].filter(Boolean).join(' · ')
}

function checked(status: WorkInputCheck) {
  if (status.status !== 'checked') return inputWarning[status.status]
  const details = [
    status.sources && (status.sources === 1 ? '1 source' : `${status.sources} sources`),
    status.pages && (status.pages === 1 ? '1 Page' : `${status.pages} Pages`),
    status.attachments && (status.attachments === 1 ? '1 attachment' : `${status.attachments} attachments`)
  ].filter(Boolean).join(', ')
  return (details ? `Inputs available at last check (${details}).` : 'Chat inputs available at last check.') +
    ' Check the answer itself against the planned checks.'
}

export function ReviewInputs({ brief }: { brief: WorkBrief }) {
  const [result, setResult] = useState<WorkInputCheck>()
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const sequence = useRef(0)
  useEffect(() => {
    const clear = () => {
      sequence.current++
      setResult(undefined)
      setChecking(false)
      setError('')
    }
    const off = [on('journey:changed', clear), on('bots:changed', clear), on('settings:changed', clear)]
    return () => { sequence.current++; off.forEach(fn => fn()) }
  }, [])
  async function check() {
    const request = ++sequence.current
    setChecking(true)
    setResult(undefined)
    setError('')
    try {
      const { id, conversationId, revision } = brief
      const value = await invoke('work:check-inputs', { id, conversationId, revision })
      if (sequence.current === request) setResult(value)
    } catch (cause) {
      if (sequence.current === request) setError(errorMessage(cause))
    } finally { if (sequence.current === request) setChecking(false) }
  }
  return <div className="rounded-lg border border-line-soft bg-sunken px-3 py-2 text-[12.5px] text-fg-2">
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <span>{reviewSummary(brief)}</span>
      <button type="button" disabled={checking} onClick={() => void check()} className="font-medium text-fg underline underline-offset-2">
        {checking ? 'Checking inputs…' : result ? 'Check again' : 'Check inputs'}
      </button>
    </div>
    {result && <p role="status" className={result.status === 'checked' ? 'mt-1' : 'mt-1 text-warn-fg'}>{checked(result)}</p>}
    {error && <p role="alert">{error}</p>}
  </div>
}
