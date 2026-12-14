import { BookOpen, Bot, Cable, Package, Star, Workflow } from 'lucide-react'
import { openBot } from '../../store/actions'
import { newFiles, visualModes } from '../../lib/output-options'
import { dashboardLink } from '../workspace/navigation'
import { AppBrandIcon } from '../ui/AppBrandIcon'
import { Button } from '../ui/Button'
import type { Listing } from './resources'

const icons = { Bots: Bot, Apps: Cable, Plugins: Package, Skills: BookOpen, Workflows: Workflow }
const type = { Bots: 'Bot', Apps: 'App', Plugins: 'Plugin', Skills: 'Skill', Workflows: 'Workflow' }

export function ListingCard({ row, onSelect, busy, arabic }: {
  row: Listing; onSelect: (row: Listing) => void; busy: boolean; arabic: boolean
}) {
  const destination = row.destination
  const Icon = destination.kind === 'visual' ? visualModes.find(([mode]) => mode === destination.start.mode)?.[2] ?? icons.Apps :
    destination.kind === 'document' ? newFiles.find(file => file.format === destination.format)?.icon ?? icons.Apps :
    destination.kind === 'dashboard' ? dashboardLink.icon : icons[row.group]
  const installed = row.installed?.length === 1 ? row.installed[0] : undefined
  const status = row.status === 'Available' && row.featured ? 'Featured' : row.status
  const label = row.action + ' ' + row.title + (row.includedWith ? ' in ' + row.includedWith : '')
  return <li className="flex min-w-0 flex-col gap-3 rounded-xl border border-line-soft bg-pane p-4 transition-colors focus-within:border-line-strong hover:border-line-strong">
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-hover text-fg-2">
          {destination.kind === 'app' && destination.id ? <AppBrandIcon id={destination.id} size={18} /> : <Icon size={17} aria-hidden="true" />}
        </span>
        <span className="min-w-0 break-words">{destination.kind === 'server' ? 'Connector' : type[row.group]} · {row.category}</span>
      </div>
      <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-fg-2">
        {status === 'Featured' && <Star size={12} aria-hidden="true" />}{status}
      </span>
    </div>
    <div className="flex-1 space-y-1.5">
      <h2 className="break-words text-[15px] font-semibold leading-snug" dir="auto">{row.title}</h2>
      {arabic && row.arabic && <p dir="rtl" lang="ar" className="text-ui font-medium text-fg">{row.arabic}</p>}
      <p className="line-clamp-3 break-words text-ui leading-relaxed text-fg-2" dir="auto">{row.description}</p>
      {row.subtitle && <p className="break-words text-xs text-fg-3" dir="auto">{row.subtitle}</p>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" data-resource={row.key} disabled={busy} aria-label={label} onClick={() => onSelect(row)}>{row.action}</Button>
      {installed && <button type="button" className="min-h-8 min-w-0 truncate px-1 text-[12.5px] font-medium text-fg-2 hover:underline"
        title={installed.name} onClick={() => void openBot(installed.id)}>Open <bdi>@{installed.handle}</bdi></button>}
      {row.installed && row.installed.length > 1 && <span className="text-xs text-fg-3">{row.installed.length} copies</span>}
    </div>
  </li>
}
