import { ArrowUpRight, BookOpen } from 'lucide-react'
import { openSettings, navigate, type WorkspacePage } from '../../store/ui'
import { Button } from '../ui/Button'
import { WorkspacePageFrame } from './WorkspacePageFrame'

const guides: Array<{ page: WorkspacePage; name: string; guide: string }> = [
  { page: 'dashboard', name: 'Build a dashboard', guide: 'Compare series, inspect exact chart values, or keep a KPI in sight. Open a bot-created card’s source to ask for a revision.' },
  { page: 'workflows', name: 'Run a workflow', guide: 'Choose a template or build steps for your bots. Supply an input, follow each result and respond when a step needs your approval.' },
  { page: 'tasks', name: 'Find a conversation', guide: 'Search threads, check unread work or open the task activity view to follow a handoff.' },
  { page: 'schedules', name: 'Plan recurring work', guide: 'Choose the bot that will own a routine, set its prompt and cadence, then review its planned dates and recorded runs.' },
  { page: 'analytics', name: 'Understand usage', guide: 'Filter by bot and time period to see turns, errors and the token counts your providers report.' },
  { page: 'marketplace', name: 'Add a bot, app or skill', guide: 'Search by task, then review a bot, app, bundle, skill or workflow. In chat, use @ to choose a specialist, $ for assigned skills and / for commands.' }
]

export function HelpView() {
  return <WorkspacePageFrame title="Help">
    <h2 className="text-xl font-semibold tracking-tight">Using your workspace</h2>
    <div className="grid gap-3 md:grid-cols-2">{guides.map(g => <button type="button" key={g.page}
      onClick={() => navigate({ kind: g.page })} className="rounded-xl border border-line-soft p-4 text-left hover:bg-hover">
      <span className="flex items-center justify-between gap-3 font-semibold">{g.name}<ArrowUpRight size={16} /></span>
      <span className="mt-2 block text-ui leading-relaxed text-fg-3">{g.guide}</span>
    </button>)}</div>
    <Button onClick={() => openSettings('providers')}>Codex and model accounts</Button>
    <p className="max-w-2xl text-ui text-fg-3">When a bot asks for input, choose an option or write your own answer in the chat. Open the fai desktop companion to return to the conversation behind an action or result.</p>
    <div className="flex flex-wrap gap-4 text-ui text-fg-2">
      <a className="inline-flex items-center gap-1.5 underline" target="_blank" rel="noreferrer" href="https://github.com/fai-qa/faibots/releases/latest"><BookOpen size={14} /> Release notes and downloads</a>
      <a className="underline" target="_blank" rel="noreferrer" href="https://github.com/fai-qa/faibots/issues">Report a problem</a>
    </div>
  </WorkspacePageFrame>
}
