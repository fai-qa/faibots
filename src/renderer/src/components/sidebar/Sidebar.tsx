import clsx from 'clsx'
import { Archive, ChevronRight, EyeOff, Folder, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, SquarePen } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Project } from '@shared/domain'
import { useData } from '../../store/data'
import { openSettings, navigate, toggleSidebar, useUi } from '../../store/ui'
import { sidebarSections, type SidebarItem } from '../../lib/sidebar'
import { projectNames } from '../../lib/distinct-names'
import { Character } from '../avatar/BotAvatar'
import { IconButton } from '../ui/Button'
import { Kbd } from '../ui/Badge'
import { modKey } from '../../lib/format'
import { isMockBridge } from '../../lib/bridge'
import { SidebarRow } from './SidebarRow'
import { useFocusTrap } from '../ui/Dialog'

import { WorkspaceLinks } from '../workspace/WorkspaceLinks'
import { CodexAccountShortcut } from '../settings/CodexAccount'

export function Sidebar() {
  const settingsActive = useUi((s) => s.route.kind === 'settings')
  const storedCompact = useUi((s) => s.compactSidebar)
  const overlayOpen = useUi((s) => s.sidebarOverlayOpen)
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 760)
  const compact = narrow ? !overlayOpen : storedCompact
  const focusSearch = useUi((s) => s.focusSearch)
  const bots = useData((s) => s.bots)
  const conversations = useData((s) => s.conversations)
  const projects = useData((s) => s.projects)
  const labels = useMemo(() => projectNames(projects), [projects])
  const userName = useData((s) => s.settings?.userName)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const resized = () => {
      const next = window.innerWidth < 760
      setNarrow(next)
      if (!next) useUi.setState({ sidebarOverlayOpen: false })
    }
    window.addEventListener('resize', resized)
    return () => window.removeEventListener('resize', resized)
  }, [])

  useEffect(() => {
    if (focusSearch) {
      if (narrow) useUi.setState({ sidebarOverlayOpen: true })
      else useUi.setState({ compactSidebar: false })
      setTimeout(() => searchRef.current?.focus(), 0)
    }
  }, [focusSearch])

  const sections = useMemo(() => sidebarSections(bots, conversations, query), [bots, conversations, query])
  const searching = Boolean(query.trim())
  const empty = (searching || !sections.main) && !sections.pinned.length && !sections.bots.length &&
    !sections.groups.length && !sections.hidden.length && !sections.archived.length

  const renderList = (items: SidebarItem[]) => items.map((item) => <SidebarRow key={item.key} item={item} compact={compact} />)

  const content = (
    <aside
      className={clsx('flex h-full shrink-0 flex-col border-r border-line-soft bg-sidebar transition-[width] duration-150', compact ? 'w-[68px]' : 'w-[264px]')}
      aria-label="Bots and groups"
    >
      <div className={clsx('drag flex h-[52px] shrink-0 items-center gap-2', compact ? 'justify-center' : 'pl-4 pr-2.5')}>
        {compact ? <SidebarToggle compact /> : <Character shape="squircle" color="black" size={22} seed="faibots" />}
        {!compact && (
          <>
            <span className="flex flex-1 items-center gap-2">
              <span className="text-[14px] font-semibold tracking-[-0.01em] text-fg">faibots</span>
              {isMockBridge() && (
                <span title="No backend: this is the UI preview with sample data" className="rounded-pill bg-warn/15 px-1.5 py-px text-2xs font-medium text-warn-fg">
                  Preview
                </span>
              )}
            </span>
            <IconButton icon={SquarePen} label={`New chat (${modKey}+Shift+N)`} onClick={() => navigate({ kind: 'new-chat' })} />
            <SidebarToggle compact={false} />
          </>
        )}
      </div>

      {sections.main && (
        <div className={clsx('px-2 pb-1.5', compact && 'flex justify-center')}>
          <SidebarRow item={sections.main} compact={compact} />
        </div>
      )}

      {!compact && (
        <div className="px-2.5 pb-1.5">
          <div className="flex h-8 items-center gap-2 rounded-control bg-hover px-2.5 focus-within:bg-pane focus-within:ring-[3px] focus-within:ring-focus/15">
            <Search size={14} className="shrink-0 text-fg-3" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setQuery('')
                  searchRef.current?.blur()
                }
              }}
              placeholder="Search bots"
              aria-label="Search bots"
              className="min-w-0 flex-1 bg-transparent text-ui text-fg outline-none placeholder:text-fg-4"
            />
            {!query && <Kbd>{modKey}⇧F</Kbd>}
          </div>
        </div>
      )}

      <div className={clsx('pb-1', compact ? 'flex justify-center px-2' : 'px-2')}>
        <button
          type="button"
          onClick={() => useUi.setState({ newBotOpen: true })}
          title={`New Bot (${modKey}+N)`}
          aria-label="New Bot"
          className={clsx(
            'flex items-center gap-2.5 rounded-control text-ui font-medium text-fg-2 transition-[background-color,color,translate] duration-150 hover:-translate-y-px hover:bg-hover hover:text-fg active:translate-y-0',
            compact ? 'size-11 justify-center' : 'h-11 w-full px-2.5'
          )}
        >
          <span className="flex size-7 items-center justify-center rounded-[30%] border border-dashed border-line-strong">
            <Plus size={15} />
          </span>
          {!compact && 'New Bot'}
        </button>
      </div>

      <nav id="main-sidebar-navigation" className="scroll-y min-h-0 flex-1 px-2 pb-3">
        <WorkspaceLinks compact={compact} />
        {sections.pinned.length > 0 && (
          <Section title="Pinned" compact={compact}>
            {renderList(sections.pinned)}
          </Section>
        )}
        {sections.bots.length > 0 && (
          <Section title="Bots" compact={compact}>
            {renderList(sections.bots)}
          </Section>
        )}
        {sections.groups.length > 0 && (
          <Section title="Groups" compact={compact}>
            {renderList(sections.groups)}
          </Section>
        )}
        <section className="pt-3" aria-label="Projects">
          {compact ? (
            <div className="mx-auto mb-1 h-px w-6 bg-line" />
          ) : (
            <div className="flex items-center justify-between px-2.5 pb-1">
              <h2 className="text-[12px] font-semibold text-fg-3">Projects</h2>
              <button
                type="button"
                title="New Project"
                aria-label="New Project"
                onClick={() => useUi.setState({ newProjectOpen: true })}
                className="flex size-7 items-center justify-center rounded-control text-fg-3 transition-colors duration-150 hover:bg-hover hover:text-fg"
              >
                <Plus size={13} />
              </button>
            </div>
          )}
          <div className={clsx('flex flex-col', compact ? 'items-center gap-1' : 'gap-px')}>
            {projects.map((project) => (
              <ProjectRow key={project.id} project={project} label={labels.get(project.id)!} compact={compact} />
            ))}
          </div>
          {projects.length === 0 && !compact && (
            <p className="px-3 py-1.5 text-[12px] text-fg-4">No projects yet.</p>
          )}
        </section>
        <BotCollection items={sections.hidden} compact={compact} searching={searching} kind="hidden" />
        <BotCollection items={sections.archived} compact={compact} searching={searching} kind="archived" />
        {empty && !compact && (
          <p className="px-3 py-6 text-center text-[12.5px] text-fg-3">{query ? 'No matching specialists or groups' : 'No Bots yet. Create one to get started.'}</p>
        )}
      </nav>

      <div className={clsx('border-t border-line-soft px-2 py-1', compact && 'flex justify-center')}><CodexAccountShortcut compact={compact} /></div>
      <div className={clsx('border-t border-line-soft py-2', compact ? 'flex justify-center px-2' : 'px-2')}>
        <button
          type="button"
          onClick={() => openSettings()}
          title={`Settings (${modKey}+,)`}
          aria-label="Settings"
          aria-current={settingsActive ? 'page' : undefined}
          className={clsx(
            'flex items-center gap-2.5 rounded-control text-ui text-fg-2 transition-[background-color,color,translate] duration-150 hover:-translate-y-px hover:bg-hover hover:text-fg active:translate-y-0',
            settingsActive && 'bg-active font-medium text-fg',
            compact ? 'size-11 justify-center' : 'h-11 w-full px-2.5'
          )}
        >
          <Settings size={16} className="shrink-0" />
          {!compact && (
            <>
              <span className="flex-1 text-left">Settings</span>
              {userName && <span className="truncate text-[12px] text-fg-4">{userName}</span>}
            </>
          )}
        </button>
      </div>
    </aside>
  )
  if (!narrow || !overlayOpen) return content
  return <>
    <div className="w-[68px] shrink-0" aria-hidden="true" />
    <div className="fixed inset-0 z-40 bg-scrim" onMouseDown={(event) => {
      if (event.target === event.currentTarget) useUi.setState({ sidebarOverlayOpen: false })
    }}>
      <SidebarDialog>{content}</SidebarDialog>
    </div>
  </>
}

function BotCollection({ items, compact, searching, kind }: {
  items: SidebarItem[]
  compact: boolean
  searching: boolean
  kind: 'hidden' | 'archived'
}) {
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  const title = kind === 'hidden' ? 'Hidden Bots' : 'Archived bots'
  const Icon = kind === 'hidden' ? EyeOff : Archive
  const label = `${title} (${items.length})`
  const listId = `sidebar-${kind}-bots`
  const expanded = open || (searching && !compact)
  return (
    <section className="pt-3" aria-label={title}>
      {searching && !compact ? (
        <h2 className="px-2.5 pb-1 text-[12px] font-semibold text-fg-3">{label}</h2>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={clsx('flex items-center gap-1 rounded-control text-[12px] font-semibold text-fg-3 hover:bg-hover hover:text-fg',
            compact ? 'mx-auto size-11 justify-center' : 'h-8 w-full px-2')}
          aria-label={label}
          title={label}
          aria-expanded={open}
          aria-controls={listId}
        >
          <ChevronRight size={13} className={clsx('transition-transform', open && 'rotate-90')} aria-hidden="true" />
          {compact ? <Icon size={16} aria-hidden="true" /> : <>{title} <span className="font-normal text-fg-4">{items.length}</span></>}
        </button>
      )}
      <div id={listId} className={clsx(expanded ? 'flex flex-col' : 'hidden', compact && 'items-center gap-1')}>
        {expanded && items.map(item => <SidebarRow key={item.key} item={item} compact={compact} />)}
      </div>
    </section>
  )
}

function SidebarToggle({ compact }: { compact: boolean }) {
  return <IconButton icon={compact ? PanelLeftOpen : PanelLeftClose}
    label={`${compact ? 'Expand' : 'Collapse'} sidebar (${modKey}+B)`}
    aria-expanded={!compact} aria-controls="main-sidebar-navigation" data-sidebar-toggle
    onClick={toggleSidebar} />
}

function SidebarDialog({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useFocusTrap(ref, () => useUi.setState({ sidebarOverlayOpen: false }))
  useEffect(() => () => {
    setTimeout(() => document.querySelector<HTMLElement>('[data-sidebar-toggle]')?.focus(), 0)
  }, [])
  return <div ref={ref} role="dialog" aria-modal="true" aria-label="Navigation" tabIndex={-1} onKeyDown={(event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyB') {
      event.preventDefault(); event.stopPropagation(); toggleSidebar()
    }
  }}
    className="h-full w-fit max-w-[90vw] outline-none">{children}</div>
}

function Section({ title, compact, children }: { title: string; compact: boolean; children: React.ReactNode }) {
  return (
    <section className="pt-3 first:pt-1" aria-label={title}>
      {compact ? <div className="mx-auto mb-1 h-px w-6 bg-line" /> : <h2 className="px-2.5 pb-1 text-[12px] font-semibold text-fg-3">{title}</h2>}
      <div className={clsx('flex flex-col', compact ? 'items-center gap-1' : 'gap-px')}>{children}</div>
    </section>
  )
}

function ProjectRow({ project, label, compact }: { project: Project; label: string; compact: boolean }) {
  const route = useUi((s) => s.route)
  const active = route.kind === 'project' && route.id === project.id
  const open = () => navigate({ kind: 'project', id: project.id })
  if (compact) {
    return (
      <button
        type="button"
        onClick={open}
        title={label}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        className={clsx(
          'relative flex size-11 items-center justify-center rounded-control transition-[background-color,translate] duration-150 hover:-translate-y-[2px] hover:z-[1]',
          active ? 'bg-active' : 'hover:bg-hover'
        )}
      >
        <Folder size={18} className="text-fg-2" />
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={open}
      title={label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={clsx(
        'relative flex h-[34px] w-full items-center gap-2.5 rounded-control px-2.5 text-left transition-[background-color,translate] duration-150 hover:-translate-y-[2px] hover:z-[1]',
        active ? 'bg-active' : 'hover:bg-hover'
      )}
    >
      <Folder size={15} className="shrink-0 text-fg-3" />
      <bdi className="truncate text-ui font-medium text-fg">{project.name}</bdi>
      {label !== project.name && <span className="shrink-0 text-xs text-fg-3">{label.slice(project.name.length)}</span>}
    </button>
  )
}
