import { BookOpen, Bot, Cable, Package, Workflow } from 'lucide-react'
import { openBot } from '../../store/actions'
import { newFiles, visualModes } from '../../lib/output-options'
import { dashboardLink } from '../workspace/navigation'
import { AppBrandIcon } from '../ui/AppBrandIcon'
import { DirectoryItem } from '../ui/DirectoryItem'
import type { Listing } from './resources'

const icons = { Bots: Bot, Apps: Cable, Plugins: Package, Skills: BookOpen, Workflows: Workflow }

export function ListingCard({ row, onSelect, busy, arabic, grouped }: {
  row: Listing; onSelect: (row: Listing) => void; busy: boolean; arabic: boolean; grouped: boolean
}) {
  const destination = row.destination
  const Icon = destination.kind === 'visual' ? visualModes.find(([mode]) => mode === destination.start.mode)?.[2] ?? icons.Apps :
    destination.kind === 'document' ? newFiles.find(file => file.format === destination.format)?.icon ?? icons.Apps :
    destination.kind === 'dashboard' ? dashboardLink.icon : icons[row.group]
  const installed = row.installed?.length === 1 ? row.installed[0] : undefined
  const label = row.action + ' ' + row.title + (row.includedWith ? ' in ' + row.includedWith : '')
  const status = row.featured && !grouped && row.status === 'Available' ? 'Featured' :
    ['Set up', 'Available', 'Included'].includes(row.status) ? '' : row.status
  const kind = grouped ? '' : row.group === 'Plugins' ? 'Plugin bundle' : destination.kind === 'server' ? 'Saved connection' : ''
  const details = [kind, status, (!grouped || row.added || row.includedWith) && row.subtitle,
    row.installed && row.installed.length > 1 && row.installed.length + ' copies'].filter(Boolean).join(' · ')
  const localized = arabic && row.arabic
  return <li className="min-w-0">
    <DirectoryItem name={row.title} description={row.description} resource={row.key}
      label={label} disabled={busy} onClick={() => onSelect(row)}
      icon={row.brand ? <AppBrandIcon id={row.brand} size={26} /> : <Icon size={21} aria-hidden="true" />}
      action={row.added && row.status !== 'Built in' ? 'manage' : row.added || row.includedWith ? 'open' : 'add'}
      note={(localized || details) && <>
        {localized && <span className="block text-fg" dir="rtl" lang="ar">{localized}</span>}
        {details && <bdi>{details}</bdi>}
      </>} />
    {installed && <button type="button" className="ml-14 min-h-8 max-w-[calc(100%-4rem)] truncate px-1 text-xs font-medium text-fg-2 hover:underline"
      title={installed.name} onClick={() => void openBot(installed.id)}>Open <bdi>@{installed.handle}</bdi></button>}
  </li>
}
