import { LibraryBig, BookOpen, CalendarDays, ChartNoAxesColumn, LayoutDashboard, MessagesSquare, Store, Workflow, type LucideIcon } from 'lucide-react'
import type { WorkspacePage } from '../../store/ui'

export const dashboardLink = {
  kind: 'dashboard', label: 'Dashboard', icon: LayoutDashboard,
  detail: 'Use Import CSV or Add card, then choose Publish report to review and export saved cards.',
  arabic: 'لوحة التحكم لاستيراد بيانات CSV وإنشاء تقارير من البطاقات المحفوظة.',
  keywords: 'لوحة المعلومات لوحة البيانات لوحة قيادة تقارير'
} as const

export const workspaceLinks: ReadonlyArray<{ kind: WorkspacePage; label: string; icon: LucideIcon }> = [
  dashboardLink,
  { kind: 'workflows', label: 'Workflows', icon: Workflow },
  { kind: 'tasks', label: 'Threads', icon: MessagesSquare },
  { kind: 'schedules', label: 'Schedule', icon: CalendarDays },
  { kind: 'analytics', label: 'Analytics', icon: ChartNoAxesColumn },
  { kind: 'library', label: 'Library', icon: LibraryBig },
  { kind: 'marketplace', label: 'Marketplace', icon: Store },
  { kind: 'help', label: 'Help', icon: BookOpen }
]
