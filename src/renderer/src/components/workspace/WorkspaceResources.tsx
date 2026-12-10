import { useState } from 'react'
import { ArrowUpRight, BookOpen } from 'lucide-react'
import { useAsync } from '../../lib/hooks'
import { invoke } from '../../lib/bridge'
import { run } from '../../store/actions'
import { useData } from '../../store/data'
import { openSettings, navigate, useUi, type WorkspacePage } from '../../store/ui'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { ConnectorsSection } from '../settings/ConnectorsSection'
import { PluginsTab } from '../settings/PluginsTab'
import { SkillsTab } from '../details/SkillsTab'
import { WorkspacePageFrame } from './WorkspacePageFrame'

function BundledBots() {
  const catalog = useAsync(() => invoke('marketplace:list', undefined), [])
  const [search, setSearch] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const q = search.trim().toLowerCase()
  const rows = (catalog.data ?? []).filter(r => [r.name, r.label, r.description].some(s => s.toLowerCase().includes(q)))
  const review = async (id: string) => {
    setReviewing(true)
    try { await run('marketplace:review', { id }, 'Could not open the bot review.') }
    finally { setReviewing(false) }
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <TextInput aria-label="Search bots" placeholder="Find a bot by name or task" value={search} onChange={e => setSearch(e.target.value)} className="max-w-md" />
      {catalog.data && <span className="text-xs text-fg-3">{rows.length} {rows.length === 1 ? 'bot' : 'bots'}</span>}
    </div>
    {catalog.loading && <p role="status">Loading bots…</p>}
    {catalog.error && <p role="alert">{catalog.error} <button className="underline" onClick={catalog.reload}>Retry</button></p>}
    <ul className="grid gap-3 md:grid-cols-2">
      {rows.map(r => <li key={r.id} className="flex flex-col items-start gap-2 rounded-xl border border-line-soft p-4">
        <h2 className="font-semibold">{r.name}</h2><p className="flex-1 text-ui text-fg-3">{r.description}</p>
        <Button size="sm" disabled={reviewing} aria-label={'Review ' + r.name} onClick={() => void review(r.id)}>Review bot</Button>
      </li>)}
    </ul>
    {catalog.data && !rows.length && <p className="text-ui text-fg-3">{search ? 'No matching bots. Try a job like “draft a reply” or a name like “Business User”.' : 'No bots are available in this build.'}</p>}
  </div>
}

function BotSkills() {
  const bots = useData(s => s.bots)
  const [botId, setBotId] = useState('')
  const bot = bots.find(b => b.id === botId) ?? bots.find(b => b.isPrimary) ?? bots[0]
  return <div className="space-y-2">
    {bot ? <><label className="block max-w-sm space-y-1 text-xs">Skills for
      <Select value={bot.id} onChange={e => setBotId(e.target.value)}>{bots.map(b => <option value={b.id} key={b.id}>{b.name}</option>)}</Select>
      </label><SkillsTab key={bot.id} bot={bot} /></> :
      <Button onClick={() => useUi.setState({ newBotOpen: true })}>Create a bot to assign skills</Button>}
  </div>
}

export function MarketplaceView() {
  const [section, setSection] = useState<'Bots' | 'Apps' | 'Plugins' | 'Skills'>('Bots')
  return <WorkspacePageFrame title="Marketplace">
    <div className="flex gap-1 border-b border-line-soft pb-2" role="group" aria-label="Marketplace sections">
      {(['Bots', 'Apps', 'Plugins', 'Skills'] as const).map(s => <Button key={s} size="sm" variant={section === s ? 'primary' : 'ghost'} aria-pressed={section === s} onClick={() => setSection(s)}>{s}</Button>)}
    </div>
    {section === 'Bots' ? <BundledBots /> : section === 'Apps' ? <ConnectorsSection /> : section === 'Plugins' ? <PluginsTab /> : <BotSkills />}
  </WorkspacePageFrame>
}

const guides: Array<{ page: WorkspacePage; name: string; guide: string }> = [
  { page: 'dashboard', name: 'Build a dashboard', guide: 'Compare series, inspect exact chart values, or keep a KPI in sight. Open a bot-created card’s source to ask for a revision.' },
  { page: 'workflows', name: 'Run a workflow', guide: 'Choose a template or build steps for your bots. Supply an input, follow each result and respond when a step needs your approval.' },
  { page: 'tasks', name: 'Find a conversation', guide: 'Search threads, check unread work or open the task activity view to follow a handoff.' },
  { page: 'schedules', name: 'Plan recurring work', guide: 'Choose the bot that will own a routine, set its prompt and cadence, then review its planned dates and recorded runs.' },
  { page: 'analytics', name: 'Understand usage', guide: 'Filter by bot and time period to see turns, errors and the token counts your providers report.' },
  { page: 'marketplace', name: 'Add a bot, app or skill', guide: 'Choose a bot for a task and review its instructions before adding it. Open Apps to configure a connector or Skills to choose what a bot can use.' }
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
