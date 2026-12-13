import { useState } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import { useData } from '../../store/data'
import { navigate, useUi } from '../../store/ui'
import { conversationTitle, membersOf } from '../../lib/bots'
import { relative } from '../../lib/format'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { BotAvatar, GroupAvatar } from '../avatar/BotAvatar'
import { ActivityView } from '../activity/ActivityView'
import { WorkspacePageFrame } from './WorkspacePageFrame'

export function ThreadsView() {
  const conversations = useData(s => s.conversations)
  const botMap = useData(s => s.botMap)
  const lastEntry = useData(s => s.lastEntry)
  const [query, setQuery] = useState('')
  const route = useUi(s => s.route)
  const [threadFilter, setThreadFilter] = useState('all')
  const filter = route.kind === 'tasks' && route.view === 'activity' ? 'activity' : threadFilter
  const setFilter = (next: string) => {
    if (next !== 'activity') setThreadFilter(next)
    navigate(next === 'activity' ? { kind: 'tasks', view: 'activity' } : { kind: 'tasks' })
  }
  const q = query.trim().toLowerCase()
  const filtered = conversations.filter(c => (filter !== 'unread' || c.unreadCount > 0)
    && [conversationTitle(c, botMap), ...membersOf(c, botMap).map(b => b.name), lastEntry[c.id]?.text ?? '']
      .some(s => s.toLowerCase().includes(q))).sort((a, b) => b.lastEntryAt - a.lastEntryAt)
  return <WorkspacePageFrame title="Threads" action={<Button size="sm" icon={MessageSquarePlus} onClick={() => navigate({ kind: 'new-chat' })}>New chat</Button>}>
    <div className="flex flex-wrap items-center gap-2">
      <Select aria-label="Thread view" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">All threads</option><option value="unread">Unread</option><option value="activity">Task activity</option>
      </Select>
      {filter !== 'activity' && <TextInput aria-label="Search threads" placeholder="Search threads" value={query} onChange={e => setQuery(e.target.value)} className="max-w-sm" />}
    </div>
    {filter === 'activity' ? <ActivityView /> : <ul className="divide-y divide-line-soft">
      {filtered.map(c => {
        const bots = membersOf(c, botMap)
        return <li key={c.id}><button type="button" className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-hover"
          onClick={() => navigate({ kind: 'conversation', id: c.id })}>
          {bots.length === 1 ? <BotAvatar bot={bots[0]!} size={32} /> : <GroupAvatar bots={bots} size={32} />}
          <span className="min-w-0 flex-1"><span className="block truncate text-ui font-semibold">{conversationTitle(c, botMap)}</span>
            <span className="block truncate text-[12px] text-fg-3">{lastEntry[c.id]?.text || (c.kind === 'exchange' ? 'Bot handoff' : c.kind === 'group' ? 'Group chat' : 'Direct conversation')}</span>
          </span>
          {c.unreadCount > 0 && <span className="rounded-pill bg-active px-2 text-xs">{c.unreadCount} unread</span>}
          {c.lastEntryAt > 0 && <time className="text-xs text-fg-3">{relative(c.lastEntryAt)}</time>}
        </button></li>
      })}
      {!filtered.length && <li className="p-5 text-ui text-fg-3">{q ? 'No matching threads.' : filter === 'unread' ? 'You’re caught up.' : 'Start a chat to open your first thread.'}</li>}
    </ul>}
  </WorkspacePageFrame>
}
