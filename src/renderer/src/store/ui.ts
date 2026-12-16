// UI state: where you are, which panes and dialogs are open, drafts and toasts.

import { create } from 'zustand'
import type { Id } from '@shared/domain'
import type { FileFormat } from '../lib/office/download'

export type WorkspacePage = 'dashboard' | 'workflows' | 'tasks' | 'schedules' | 'analytics' | 'marketplace' | 'library' | 'help'

export type Route = { kind: Exclude<WorkspacePage, 'tasks' | 'workflows' | 'marketplace'> } | { kind: 'tasks'; view?: 'activity' }
  | { kind: 'marketplace'; browse?: 'Skills' | 'Apps' | 'Plugins'; serverId?: Id; pluginId?: Id }
  | { kind: 'workflows'; workflowId?: Id; runId?: Id; reviewRevision?: number } | { kind: 'conversation'; id: Id } | { kind: 'project'; id: Id; pageId?: Id }
  | { kind: 'new-chat' } | { kind: 'home' } | { kind: 'settings'; section: SettingsSection }

export type DetailsTab = 'review' | 'activity' | 'meetings' | 'profile' | 'memory' | 'skills' | 'routines' | 'tools' | 'connectors'

const settingsSections = ['plugins', 'general', 'providers', 'connectors', 'permissions', 'background', 'usage', 'appearance', 'workspace', 'about'] as const
export type SettingsSection = typeof settingsSections[number]

export type { ChatDraft as Draft } from '../lib/composer-draft'
import type { ChatDraft as Draft } from '../lib/composer-draft'

export interface Toast {
  id: number
  message: string
  tone: 'info' | 'error' | 'success'
}

export interface ConfirmRequest {
  title: string
  body?: string
  confirmLabel: string
  danger?: boolean
  resolve: (ok: boolean) => void
}

export interface UiState {
  route: Route
  back: Route[]
  forward: Route[]
  detailsOpen: boolean
  detailsTab: DetailsTab
  /** In a group: the member whose profile is open in the details pane. */
  detailsBotId: Id | null
  lastSettingsSection: SettingsSection
  paletteOpen: boolean
  findOpen: boolean
  newBotOpen: boolean
  newFile?: FileFormat
  newProjectOpen: boolean
  compactSidebar: boolean
  /** Narrow-window navigation is temporary; the desktop rail preference stays unchanged. */
  sidebarOverlayOpen: boolean
  avatarEditorBotId: Id | null
  drafts: Record<string, Draft>
  /** A chat being opened owns the submitted draft until the send is accepted. */
  openingDraft?: Draft
  newChatTarget?: { ids: Id[]; name: string }
  toasts: Toast[]
  confirm: ConfirmRequest | null
  /** Bumped to ask a component to take focus. */
  focusComposer: number
  focusSearch: number
}

const STORAGE_KEY = 'faibots.ui.v1'

interface Persisted {
  lastSettingsSection: SettingsSection
  drafts: Record<string, Draft>
  newChatTarget?: UiState['newChatTarget']
  compactSidebar: boolean
  detailsOpen: boolean
}

function loadPersisted(): Partial<Persisted> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Partial<Persisted>) : {}
  } catch {
    return {}
  }
}

const persisted = loadPersisted()

export const useUi = create<UiState>()(() => ({
  route: { kind: 'home' },
  back: [],
  forward: [],
  detailsOpen: persisted.detailsOpen ?? false,
  detailsTab: 'profile',
  detailsBotId: null,
  lastSettingsSection: persisted.lastSettingsSection && persisted.lastSettingsSection !== 'usage' && settingsSections.includes(persisted.lastSettingsSection) ? persisted.lastSettingsSection : 'general',
  paletteOpen: false,
  findOpen: false,
  newBotOpen: false,
  newProjectOpen: false,
  compactSidebar: persisted.compactSidebar ?? false,
  sidebarOverlayOpen: false,
  avatarEditorBotId: null,
  drafts: persisted.drafts ?? {},
  newChatTarget: persisted.drafts?.['new-chat'] && Array.isArray(persisted.newChatTarget?.ids) &&
    persisted.newChatTarget.ids.every(id => typeof id === 'string') && typeof persisted.newChatTarget.name === 'string'
    ? persisted.newChatTarget : undefined,
  toasts: [],
  confirm: null,
  focusComposer: 0,
  focusSearch: 0
}))

let saveTimer: ReturnType<typeof setTimeout> | undefined
function flushDraftsAndLayout() {
  if (saveTimer === undefined) return
  clearTimeout(saveTimer)
  saveTimer = undefined
  const { lastSettingsSection, drafts, compactSidebar, detailsOpen, openingDraft, newChatTarget } = useUi.getState()
  const data: Persisted = { lastSettingsSection, drafts: openingDraft ? { 'new-chat': openingDraft, ...drafts } : drafts,
    newChatTarget: openingDraft || drafts['new-chat'] ? newChatTarget : undefined, compactSidebar, detailsOpen }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch {
    // Storage full or blocked: drafts just won't survive a restart.
  }
}
useUi.subscribe((s, previous) => {
  if (s.drafts === previous.drafts && s.newChatTarget === previous.newChatTarget &&
      s.openingDraft === previous.openingDraft && s.lastSettingsSection === previous.lastSettingsSection &&
      s.compactSidebar === previous.compactSidebar && s.detailsOpen === previous.detailsOpen) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(flushDraftsAndLayout, 300)
})
// A fast close, including one immediately after pausing a chat, can beat the debounce.
if (typeof window !== 'undefined') window.addEventListener?.('pagehide', flushDraftsAndLayout)

const sameRoute = (a: Route, b: Route) => {
  if (a.kind !== b.kind) return false
  if (a.kind === 'tasks' && b.kind === 'tasks') return a.view === b.view
  if (a.kind === 'workflows' && b.kind === 'workflows') return a.workflowId === b.workflowId && a.runId === b.runId && a.reviewRevision === b.reviewRevision
  if (a.kind === 'conversation' || a.kind === 'project') return b.kind === a.kind && a.id === b.id
  return true
}

export function navigate(route: Route): void {
  if (route.kind === 'settings' && route.section === 'usage') route = { kind: 'analytics' }
  useUi.setState((s) => {
    if (route.kind === 'settings' && s.route.kind === 'settings') {
      return { route, lastSettingsSection: route.section, sidebarOverlayOpen: false }
    }
    if (sameRoute(s.route, route)) {
      if (route.kind === 'marketplace') return { route: { ...route }, sidebarOverlayOpen: false }
      // A command can target the same route after an in-page canvas switch.
      // Reapply it without adding a duplicate entry to navigation history.
      if (route.kind === 'workflows' && route.reviewRevision !== undefined) return { route: { ...route }, sidebarOverlayOpen: false }
      return { sidebarOverlayOpen: false }
    }
    return {
      route,
      lastSettingsSection: route.kind === 'settings' ? route.section : s.lastSettingsSection,
      back: [...s.back.slice(-49), s.route],
      forward: [],
      findOpen: false,
      detailsBotId: null,
      sidebarOverlayOpen: false
    }
  })
}

export function openSettings(section = useUi.getState().lastSettingsSection): void {
  navigate({ kind: 'settings', section })
}

export function closeSettings(): void {
  const { route, back } = useUi.getState()
  if (route.kind !== 'settings') return
  if (back.length) goBack()
  else navigate({ kind: 'home' })
}

export function toggleSidebar(): void {
  if (typeof window !== 'undefined' && window.innerWidth < 760) {
    useUi.setState((s) => ({ sidebarOverlayOpen: !s.sidebarOverlayOpen }))
  } else {
    useUi.setState((s) => ({ compactSidebar: !s.compactSidebar }))
  }
}

export function goBack(): void {
  useUi.setState((s) => {
    const prev = s.back[s.back.length - 1]
    if (!prev) return {}
    return { route: prev, lastSettingsSection: prev.kind === 'settings' ? prev.section : s.lastSettingsSection, back: s.back.slice(0, -1), forward: [s.route, ...s.forward], findOpen: false, detailsBotId: null }
  })
}

export function goForward(): void {
  useUi.setState((s) => {
    const next = s.forward[0]
    if (!next) return {}
    return { route: next, lastSettingsSection: next.kind === 'settings' ? next.section : s.lastSettingsSection, back: [...s.back, s.route], forward: s.forward.slice(1), findOpen: false, detailsBotId: null }
  })
}

export function openDetails(tab?: DetailsTab, botId?: Id | null): void {
  useUi.setState((s) => ({
    detailsOpen: true,
    detailsTab: tab ?? s.detailsTab,
    detailsBotId: botId === undefined ? s.detailsBotId : botId
  }))
}

export function setDraft(key: string, draft: Draft): void {
  useUi.setState((s) => {
    const drafts = { ...s.drafts }
    if (!draft.text && draft.attachmentPaths.length === 0 && !draft.replyToId) delete drafts[key]
    else drafts[key] = draft
    return { drafts }
  })
}

let toastId = 0
export function toast(message: string, tone: Toast['tone'] = 'info'): void {
  const id = ++toastId
  useUi.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, tone }] }))
  setTimeout(() => dismissToast(id), tone === 'error' ? 6000 : 3500)
}

export function dismissToast(id: number): void {
  useUi.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
}

export function confirmDialog(req: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => {
    useUi.setState({
      confirm: {
        ...req,
        resolve: (ok) => {
          useUi.setState({ confirm: null })
          resolve(ok)
        }
      }
    })
  })
}
