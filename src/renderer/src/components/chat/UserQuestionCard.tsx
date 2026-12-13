import { MessageCircleQuestion } from 'lucide-react'
import { useState } from 'react'
import type { Entry } from '@shared/domain'
import { MAX_QUESTION_ANSWER, type QuestionResponse } from '@shared/user-questions'
import { errorMessage, invoke } from '../../lib/bridge'
import { Button } from '../ui/Button'

const outcomes = { answered: 'Answered', dismissed: 'Dismissed', interrupted: 'Turn ended without an answer' }

export function UserQuestionCard({ entry }: { entry: Entry }) {
  const info = entry.meta!.userQuestion!
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function respond(response: QuestionResponse) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await invoke('questions:respond', response)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const answer = (value: string) => respond({ questionId: info.id, action: 'answer', text: value })
  return (
    <section aria-labelledby={'question-' + entry.id} className="max-w-[560px] rounded-xl border border-line-soft bg-panel p-3.5 text-[13px]">
      <div className="flex items-start gap-2">
        <MessageCircleQuestion size={17} aria-hidden className="mt-0.5 shrink-0 text-bot-fg" />
        <p id={'question-' + entry.id} className="selectable whitespace-pre-wrap break-words font-semibold leading-5 text-fg">{entry.text}</p>
      </div>
      {info.status !== 'pending' ? <p className="mt-1.5 pl-[25px] text-xs text-fg-3">{outcomes[info.status]}</p> : (
        <form className="mt-3 space-y-2.5" onSubmit={event => { event.preventDefault(); if (text.trim()) void answer(text.trim()) }}>
          {info.options.length > 0 && <div className="flex flex-wrap gap-1.5">
            {info.options.map(option => <button key={option} type="button" disabled={busy} onClick={() => void answer(option)}
              className="rounded-lg border border-line-soft px-2.5 py-1.5 text-left font-medium text-fg hover:bg-active">
              {option}
            </button>)}
          </div>}
          <label className="block text-xs font-medium text-fg-2">
            Your answer
            <textarea aria-label="Your answer" value={text} onChange={event => setText(event.target.value)}
              maxLength={MAX_QUESTION_ANSWER} disabled={busy} rows={2}
              className="mt-1 block w-full resize-y rounded-lg border border-line-soft bg-sunken px-2.5 py-2 text-[13px] text-fg" />
          </label>
          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" size="sm" disabled={!text.trim() || busy}>Send answer</Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void respond({ questionId: info.id, action: 'dismiss' })}>Dismiss question</Button>
          </div>
          {error && <p role="alert" className="text-xs text-danger-fg">{error}</p>}
        </form>
      )}
    </section>
  )
}
