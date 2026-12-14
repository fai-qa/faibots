// mod+K "Jump to": chats, groups, actions and settings sections.

import clsx from 'clsx'
import { Search, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../../store/data'
import { navigate, useUi } from '../../store/ui'
import { openBot } from '../../store/actions'
import { conversationTitle, membersOf } from '../../lib/bots'
import { directorySearch } from '../../lib/composer-draft'
import { BotAvatar, GroupAvatar } from '../avatar/BotAvatar'
import { Kbd } from '../ui/Badge'
import { useFocusTrap } from '../ui/Dialog'
import { useCommandResources } from '../../commands/useCommandResources'
import { createPortal } from 'react-dom'

import { navigationCommands } from '../../commands/navigation'
import { useActiveOption } from '../../commands/useActiveOption'

interface Item {
  id: string
  group: 'Bots' | 'Groups' | 'Actions' | 'Settings'
  label: string
  hint?: string
  keywords?: string
  icon?: LucideIcon
  render?: React.ReactNode
  keepOpen?: boolean
  run: () => void
}

export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen)
  if (!open) return null
  return <Palette />
}

function Palette() {
  const bots = useData((s) => s.bots)
  const conversations = useData((s) => s.conversations)
  const botMap = useData((s) => s.botMap)
  const [query, setQuery] = useState('')
  const { workflows, projects, refresh, connections, providers, settings, plugins, refreshPlugins } = useCommandResources(true)
  const ref = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const close = () => useUi.setState({ paletteOpen: false })
  useFocusTrap(ref, close)

  const items = useMemo<Item[]>(() => {
    const list: Item[] = []
    for (const b of [...bots].sort((a, c) => Number(a.hidden) - Number(c.hidden) || a.name.localeCompare(c.name))) {
      list.push({
        id: `bot:${b.id}`,
        group: 'Bots',
        label: `Chat with ${b.name}`,
        hint: b.hidden ? 'Hidden' : b.label,
        keywords: `${b.handle} ${b.label}`,
        render: <BotAvatar bot={b} size={20} />,
        run: () => void openBot(b.id)
      })
    }
    for (const c of conversations.filter((x) => x.kind === 'group')) {
      list.push({
        id: `group:${c.id}`,
        group: 'Groups',
        label: conversationTitle(c, botMap),
        hint: 'Group',
        render: <GroupAvatar bots={membersOf(c, botMap)} size={20} />,
        run: () => navigate({ kind: 'conversation', id: c.id })
      })
    }
    for (const command of navigationCommands({ workflows, projects, refresh, bots: botMap, connections, providers, settings, plugins, refreshPlugins })) {
      for (const action of command.children ?? [command]) {
        if (action.unavailable || !action.run) continue
        const settings = command.id === 'settings'
        list.push({ id: action.id, group: settings ? 'Settings' : 'Actions',
          label: settings ? 'Settings: ' + action.title : action.id === 'workflow-home' ? command.title : action.title,
          icon: action.icon, hint: action.hint ?? action.badge,
          keywords: [action.slug, action.keywords, action.detail, command.title].filter(Boolean).join(' '),
          run: action.run, keepOpen: action.keepOpen })
      }
    }
    return list
  }, [bots, conversations, botMap, workflows, projects, refresh, connections, providers, settings, plugins, refreshPlugins])

  const q = directorySearch(query)
  const shown = q ? items.filter(i => directorySearch([i.label, i.keywords, i.hint].join(' ')).includes(q))
    .sort((a, b) => Number(directorySearch(b.label) === q) - Number(directorySearch(a.label) === q)) : items
  const { active, highlight: setActive } = useActiveOption(shown, q)
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, shown.length])

  const runItem = (item: Item | undefined) => {
    if (!item) return
    if (!item.keepOpen) close()
    item.run()
  }

  let lastGroup = ''
  const listId = 'workspace-command-options'
  return createPortal(
    <div className="fade-in fixed inset-0 z-50 flex justify-center bg-scrim/60 pt-[14vh]" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Jump to" className="pop-in flex h-fit max-h-[60vh] w-[min(580px,92vw)] flex-col overflow-hidden rounded-2xl bg-elevated shadow-modal">
        <div className="flex items-center gap-2.5 border-b border-line-soft px-4">
          <Search size={16} className="shrink-0 text-fg-3" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive(Math.max(0, Math.min(active + 1, shown.length - 1)))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive(Math.max(active - 1, 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                runItem(shown[active])
              }
            }}
            placeholder="Find a bot, chat, project, workflow or setting"
            aria-label="Jump to"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-activedescendant={active >= 0 ? listId + '-' + active : undefined}
            className="h-12 flex-1 bg-transparent text-[14px] text-fg outline-none placeholder:text-fg-4"
          />
          <Kbd>Esc</Kbd>
        </div>
        <div ref={listRef} id={listId} className="scroll-y min-h-0 flex-1 p-1.5" role="listbox">
          {shown.length === 0 && <p className="px-3 py-6 text-center text-[12.5px] text-fg-3">No matches for “{query}”</p>}
          {shown.map((item, i) => {
            const header = item.group !== lastGroup ? item.group : null
            lastGroup = item.group
            return (
              <div key={item.id}>
                {header && <div className="px-2.5 pb-1 pt-2.5 text-[12px] font-semibold text-fg-3">{header}</div>}
                <button
                  type="button"
                  role="option"
                  aria-label={item.label}
                  aria-description={item.hint}
                  aria-selected={i === active}
                  id={listId + '-' + i}
                  data-index={i}
                  onClick={() => runItem(item)}
                  onMouseMove={() => setActive(i)}
                  className={clsx('flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left', i === active && 'bg-hover')}
                >
                  {item.render ?? (item.icon && <item.icon size={16} className="text-fg-3" />)}
                  <span className="min-w-0 flex-1 truncate text-ui text-fg">{item.label}</span>
                  {item.hint && <span className="shrink-0 text-[12px] text-fg-4">{item.hint}</span>}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>,
    document.body
  )
}
