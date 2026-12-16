import { ArrowUpRight } from 'lucide-react'
import { openSettings, navigate, type WorkspacePage } from '../../store/ui'
import { Button } from '../ui/Button'
import { WorkspacePageFrame } from './WorkspacePageFrame'

const topics: { title: string; guides: { page: WorkspacePage; name: string; guide: string }[] }[] = [
  { title: 'Work with bots', guides: [
    { page: 'marketplace', name: 'Add a bot, app or skill', guide: 'Find a tool for your task and review its access before connecting it.' },
    { page: 'tasks', name: 'Find a conversation', guide: 'Search threads, catch up on unread replies or follow a handoff between bots.' },
    { page: 'workflows', name: 'Run a workflow', guide: 'Start from a template, give the bots a task and review any steps that need your approval.' }
  ] },
  { title: 'Plan and review work', guides: [
    { page: 'schedules', name: 'Plan recurring work', guide: 'Pick a bot, set the timing and check when the routine last ran.' },
    { page: 'dashboard', name: 'Build a dashboard', guide: 'Compare figures, track a trend or ask a bot to revise a chart it made.' },
    { page: 'analytics', name: 'Understand usage', guide: 'Filter by bot and date to see turns, errors and token counts reported by your providers.' }
  ] }
]

export function HelpView() {
  return <WorkspacePageFrame title="Help">
    <div className="@container mx-auto max-w-[860px] space-y-7">
      {topics.map(({ title, guides }) => <section key={title} aria-label={title}>
        <h2 className="mb-2 text-[17px] font-semibold tracking-tight">{title}</h2>
        <ul className="divide-y divide-line-soft">
          {guides.map(({ page, name, guide }) => <li key={page}>
            <button type="button" aria-label={name} aria-describedby={`guide-${page}`}
              onClick={() => navigate({ kind: page })}
              className="-mx-2 grid w-[calc(100%+1rem)] gap-1 rounded-md px-2 py-3 text-left text-ui hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent @lg:grid-cols-[12rem_1fr] @lg:gap-5">
              <span className="font-medium text-accent-fg">{name}</span>
              <span id={`guide-${page}`} className="leading-relaxed text-fg-2">{guide}</span>
            </button>
          </li>)}
        </ul>
      </section>)}
      <section className="space-y-3">
        <h2 className="text-[17px] font-semibold tracking-tight">Accounts and support</h2>
        <Button size="sm" onClick={() => openSettings('providers')}>Codex and model accounts</Button>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-ui text-fg-2">
          <a className="inline-flex items-center gap-1 underline underline-offset-2" target="_blank" rel="noreferrer" href="https://github.com/fai-qa/faibots/releases/latest">Release notes and downloads <ArrowUpRight aria-hidden size={14} /></a>
          <a className="inline-flex items-center gap-1 underline underline-offset-2" target="_blank" rel="noreferrer" href="https://github.com/fai-qa/faibots/issues">Report a problem <ArrowUpRight aria-hidden size={14} /></a>
        </div>
      </section>
    </div>
  </WorkspacePageFrame>
}
