import { LibraryBig, BookOpen, CalendarDays, ChartNoAxesColumn, LayoutDashboard, MessagesSquare, Store, Workflow, type LucideIcon } from 'lucide-react'
import type { WorkspacePage } from '../../store/ui'

export const workspaceLinks: ReadonlyArray<{ kind: WorkspacePage; label: string; icon: LucideIcon }> = [
  { kind: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { kind: 'workflows', label: 'Workflows', icon: Workflow },
  { kind: 'tasks', label: 'Threads', icon: MessagesSquare },
  { kind: 'schedules', label: 'Schedule', icon: CalendarDays },
  { kind: 'analytics', label: 'Analytics', icon: ChartNoAxesColumn },
  { kind: 'library', label: 'Library', icon: LibraryBig },
  { kind: 'marketplace', label: 'Marketplace', icon: Store },
  { kind: 'help', label: 'Help', icon: BookOpen }
]
