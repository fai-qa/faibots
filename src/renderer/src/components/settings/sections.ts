import { AlarmClock, ChartColumn, Cpu, Info, Palette, Plug, Settings, ShieldCheck, Folder, Puzzle, type LucideIcon } from 'lucide-react'
import type { SettingsSection } from '../../store/ui'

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
