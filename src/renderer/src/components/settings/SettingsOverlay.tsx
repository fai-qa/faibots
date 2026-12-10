import { PluginsTab } from './PluginsTab'
import clsx from 'clsx'
import { AlarmClock, ChartColumn, Cpu, Info, Palette, Plug, Settings, ShieldCheck, Folder, Search, X, type LucideIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useUi, type SettingsSection } from '../../store/ui'
import { APP_CATALOG } from '../../lib/app-catalog'
import { IconButton } from '../ui/Button'
import { useFocusTrap } from '../ui/Dialog'
import { BackgroundSection, UsageSection } from './AutomationSections'
import { ConnectorsSection } from './ConnectorsSection'
import { AboutSection, AppearanceSection, GeneralSection, PermissionsSection, WorkspaceSection } from './GeneralSections'
import { ProvidersSection } from './ProvidersSection'
import { TextInput } from '../ui/Field'

export const SETTINGS_SECTIONS: { id: SettingsSection; label: string; icon: LucideIcon; description: string }[] = [
  { id: 'general', label: 'General', icon: Settings, description: 'Your name, notifications and the model new bots start with.' },
  { id: 'providers', label: 'Models & providers', icon: Cpu, description: 'Manage model connections and choose the default for new bots.' },
  { id: 'connectors', label: 'Apps & connections', icon: Plug, description: 'Find the apps you work with, connect your own account and choose access.' },
  { id: 'plugins', label: 'Skills & plugins', icon: Plug, description: 'Add reusable ways of working. Review a bundle before it changes your workspace.' },
  { id: 'permissions', label: 'Permissions', icon: ShieldCheck, description: 'What every bot may do without asking. Each bot can override these.' },
  { id: 'background', label: 'Background & routines', icon: AlarmClock, description: 'Keep faibots running so routines can work, and let other apps start them.' },
  { id: 'usage', label: 'Usage', icon: ChartColumn, description: 'Turns and tokens per bot, from every model call your bots made.' },
  { id: 'appearance', label: 'Appearance', icon: Palette, description: 'Theme and colours.' },
  { id: 'workspace', label: 'Workspace', icon: Folder, description: 'Where bots keep their files, and how long chats stay in context.' },
  { id: 'about', label: 'About', icon: Info, description: 'Version and where your data lives.' }
]

const SECTION_KEYWORDS: Partial<Record<SettingsSection, string>> = {
  general: 'name notifications sound default model', providers: 'default model provider codex chatgpt subscription api key local ollama claude anthropic openai google gemini xai grok lm studio',
  connectors: `apps integrations connectors mcp composio oauth sign in ${APP_CATALOG.map(app => app.name).join(' ')}`,
  plugins: 'skills bundles import json', permissions: 'privacy safety approval ask access', background: 'schedule automation webhook',
  workspace: 'files folder memory context history', appearance: 'dark light system theme', about: 'version update data support'
}

export function findSettings(query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return SETTINGS_SECTIONS.filter((section) => terms.every((term) => `${section.label} ${section.description} ${SECTION_KEYWORDS[section.id] ?? ''}`.toLowerCase().includes(term)))
}

export function SettingsOverlay() {
  const section = useUi((s) => s.settingsSection)
  if (!section) return null
  return <SettingsPanel section={section} />
}

function SettingsPanel({ section }: { section: SettingsSection }) {
  const ref = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [search, setSearch] = useState('')
  const close = () => useUi.setState({ settingsSection: null })
  useFocusTrap(ref, close)
  const current = SETTINGS_SECTIONS.find((s) => s.id === section) ?? SETTINGS_SECTIONS[0]!
  const sections = findSettings(search)
  const select = (id: SettingsSection) => {
    useUi.setState({ settingsSection: id })
    content.current?.scrollTo({ top: 0 })
  }

  return createPortal(
    <div className="fade-in fixed inset-0 z-40 flex items-center justify-center bg-scrim p-3 sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="faibots settings"
        tabIndex={-1}
        className="pop-in flex h-[min(820px,94vh)] w-[min(1100px,96vw)] overflow-hidden rounded-[16px] border border-line-soft bg-elevated shadow-modal outline-none max-[700px]:flex-col"
      >
        <nav className="flex w-[235px] shrink-0 flex-col gap-1 border-r border-line-soft bg-sidebar p-3 max-[700px]:w-full max-[700px]:border-b max-[700px]:border-r-0" aria-label="Settings sections">
          <div className="px-2 pb-2 pt-1 text-[16px] font-semibold text-fg">Settings</div>
          <div className="relative mb-3"><Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-fg-3" /><TextInput aria-label="Search settings" placeholder="Find a setting" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-8" /></div>
          <div className="flex flex-col gap-1 overflow-y-auto max-[700px]:max-h-[112px] max-[700px]:flex-row max-[700px]:flex-wrap">
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => select(s.id)}
              aria-current={s.id === section ? 'page' : undefined}
              className={clsx(
                'flex min-h-10 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-ui',
                s.id === section ? 'bg-active font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg'
              )}
            >
              <s.icon size={15} className="shrink-0" />
              {s.label}
            </button>
          ))}
          {!sections.length && <p role="status" className="px-2 py-3 text-[12px] text-fg-3">No settings match. Try “model”, “apps” or “privacy”.</p>}
          </div>
          <p className="mt-auto px-2 pt-6 text-[11.5px] leading-relaxed text-fg-4 max-[700px]:hidden">Your workspace, on your computer.<br />Your accounts stay yours.</p>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex shrink-0 items-start gap-3 px-5 pb-4 pt-5 sm:px-7">
            <div className="min-w-0 flex-1">
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-fg">{current.label}</h2>
              <p className="mt-0.5 text-[12.5px] text-fg-3">{current.description}</p>
            </div>
            <IconButton icon={X} label="Close settings" onClick={close} />
          </header>
          <div ref={content} className="scroll-y min-h-0 flex-1 px-5 pb-8 pt-2 sm:px-7" key={section}>
            {section === 'plugins' && <PluginsTab />}
            {section === 'general' && <GeneralSection />}
            {section === 'providers' && <ProvidersSection />}
            {section === 'connectors' && <ConnectorsSection />}
            {section === 'permissions' && <PermissionsSection />}
            {section === 'background' && <BackgroundSection />}
            {section === 'usage' && <UsageSection />}
            {section === 'appearance' && <AppearanceSection />}
            {section === 'workspace' && <WorkspaceSection />}
            {section === 'about' && <AboutSection />}
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}
