import { PluginsTab } from './PluginsTab'
import clsx from 'clsx'
import { AlarmClock, ChartColumn, Cpu, Info, Palette, Plug, Settings, ShieldCheck, Folder, Search, ArrowLeft, ArrowUpRight, Puzzle, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { closeSettings, openSettings, type SettingsSection } from '../../store/ui'
import { APP_CATALOG } from '../../lib/app-catalog'
import { BackgroundSection } from './AutomationSections'
import { ConnectorsSection } from './ConnectorsSection'
import { AboutSection, AppearanceSection, GeneralSection, PermissionsSection, WorkspaceSection } from './GeneralSections'
import { ProvidersSection } from './ProvidersSection'
import { TextInput } from '../ui/Field'
import './settings-page.css'

export const SETTINGS_SECTIONS: { id: SettingsSection; label: string; icon: LucideIcon; description: string }[] = [
  { id: 'general', label: 'General', icon: Settings, description: 'Your name, notifications and the model new bots start with.' },
  { id: 'appearance', label: 'Appearance', icon: Palette, description: 'Theme and colours.' },
  { id: 'providers', label: 'Models & providers', icon: Cpu, description: 'Manage model connections and choose the default for new bots.' },
  { id: 'connectors', label: 'Apps & connections', icon: Plug, description: 'Find the apps you work with, connect your own account and choose access.' },
  { id: 'plugins', label: 'Skills & plugins', icon: Puzzle, description: 'Add reusable ways of working. Review a bundle before it changes your workspace.' },
  { id: 'permissions', label: 'Permissions', icon: ShieldCheck, description: 'Choose a workspace permission mode and set access for individual tools.' },
  { id: 'workspace', label: 'Workspace', icon: Folder, description: 'Where bots keep their files, and how long chats stay in context.' },
  { id: 'background', label: 'Background & routines', icon: AlarmClock, description: 'Configure scheduled routines, desktop activity and local webhook events.' },
  { id: 'usage', label: 'Analytics', icon: ChartColumn, description: 'Open workspace analytics for activity, token usage and reported costs.' },
  { id: 'about', label: 'About', icon: Info, description: 'Version and where your data lives.' }
]

const SECTION_KEYWORDS: Partial<Record<SettingsSection, string>> = {
  usage: 'spend billing calls input output errors trends charts',
  general: 'name notifications sound default model spelling personal dictionary English Arabic', providers: 'default model provider codex chatgpt subscription api key local ollama claude anthropic openai google gemini xai grok lm studio',
  connectors: `apps integrations connectors mcp composio oauth sign in ${APP_CATALOG.map(app => app.name).join(' ')}`,
  plugins: 'skills bundles import json', permissions: 'privacy safety approval ask access', background: 'schedule automation webhook',
  workspace: 'files folder memory context history', appearance: 'dark light system theme', about: 'version update data support'
}

const settingsGroups: { label: string; sections: SettingsSection[] }[] = [
  { label: 'Preferences', sections: ['general', 'appearance'] },
  { label: 'Connections & access', sections: ['providers', 'connectors', 'plugins', 'permissions'] },
  { label: 'Workspace', sections: ['workspace', 'background', 'usage', 'about'] }
]

export function findSettings(query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return SETTINGS_SECTIONS.filter((section) => terms.every((term) => `${section.label} ${section.description} ${SECTION_KEYWORDS[section.id] ?? ''}`.toLowerCase().includes(term)))
}

export function SettingsPage({ section }: { section: SettingsSection }) {
  const [search, setSearch] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const current = SETTINGS_SECTIONS.find((item) => item.id === section)!
  const sections = findSettings(search)
  useEffect(() => {
    const entry = document.activeElement
    heading.current?.focus()
    return () => {
      if (entry instanceof HTMLElement && entry.isConnected && document.activeElement === document.body) entry.focus()
    }
  }, [])
  useEffect(() => {
    setSearch((query) => findSettings(query).some((item) => item.id === section) ? query : '')
  }, [section])

  return (
    <section aria-label="faibots settings" className="settings-page flex min-h-0 min-w-0 flex-1 flex-col bg-pane">
      <header className="drag flex h-[58px] shrink-0 items-center gap-4 border-b border-line-soft px-5">
        <button type="button" aria-label="Close settings" title="Back to workspace (Esc)" onClick={closeSettings}
          className="no-drag inline-flex h-8 items-center gap-1.5 rounded-control px-2 text-[13px] text-fg-2 hover:bg-hover hover:text-fg">
          <ArrowLeft size={16} aria-hidden="true" /> Back
        </button>
        <span className="h-5 w-px bg-line-soft" aria-hidden="true" />
        <h1 ref={heading} tabIndex={-1} className="text-[18px] font-semibold tracking-tight text-fg outline-none">Settings</h1>
      </header>
      <div className="settings-layout">
        <div className="settings-index">
          <div className="relative"><Search size={15} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2.5 text-fg-3" />
            <TextInput aria-label="Search settings" placeholder="Find a setting" value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && search) { event.preventDefault(); event.stopPropagation(); setSearch('') }
                if (event.key === 'Enter' && search.trim() && sections[0]) { event.preventDefault(); openSettings(sections[0].id) }
              }}
              className="pl-8" />
          </div>
          <nav aria-label="Settings sections" className="settings-sections">
            {settingsGroups.map(group => {
              const items = group.sections.flatMap(id => sections.filter(item => item.id === id))
              if (!items.length) return null
              return <div className="settings-nav-group" key={group.label} role="group" aria-label={group.label}>
                <div className="settings-group-label" aria-hidden="true">{group.label}</div>
                {items.map(item => (
              <button key={item.id} type="button" aria-current={item.id === section ? 'page' : undefined}
                onClick={() => openSettings(item.id)} className={clsx(
                  'flex min-h-10 shrink-0 items-center gap-2.5 rounded-lg px-3 text-left text-ui',
                  item.id === section ? 'bg-active font-semibold text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg'
                )}>
                <item.icon size={16} aria-hidden="true" />{item.label}
                {item.id === 'usage' && <ArrowUpRight size={13} aria-hidden="true" className="ml-auto text-fg-3" />}
              </button>
                ))}
              </div>
            })}
            {!sections.length && <p role="status" className="p-2 text-[12px] text-fg-3">No settings match. Try “model”, “apps” or “privacy”.</p>}
          </nav>
        </div>
        <div className="settings-content scroll-y min-h-0 min-w-0" key={section} aria-labelledby="settings-heading" role="region">
          <div className="settings-reading">
            <header className="mb-6">
              <h2 id="settings-heading" className="text-[24px] font-semibold leading-tight tracking-tight text-fg">{current.label}</h2>
              <p className="mt-1.5 text-[13px] leading-relaxed text-fg-3">{current.description}</p>
            </header>
            {section === 'plugins' && <PluginsTab />}
            {section === 'general' && <GeneralSection />}
            {section === 'providers' && <ProvidersSection />}
            {section === 'connectors' && <ConnectorsSection />}
            {section === 'permissions' && <PermissionsSection />}
            {section === 'background' && <BackgroundSection />}
            {section === 'appearance' && <AppearanceSection />}
            {section === 'workspace' && <WorkspaceSection />}
            {section === 'about' && <AboutSection />}
          </div>
        </div>
      </div>
    </section>
  )
}
