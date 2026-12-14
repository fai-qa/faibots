import type { ReactNode } from 'react'
import { useId } from 'react'
import { ArrowUpRight, Ellipsis, Plus } from 'lucide-react'

export function DirectoryItem({ icon, name, description, action, label, onClick, disabled, note, resource }: {
  icon: ReactNode
  name: string
  description: string
  action: 'add' | 'manage' | 'open'
  label: string
  onClick: () => void
  disabled?: boolean
  note?: ReactNode
  resource?: string
}) {
  const detail = useId()
  const Action = action === 'manage' ? Ellipsis : action === 'open' ? ArrowUpRight : Plus
  return <button type="button" data-resource={resource} disabled={disabled}
    aria-label={label} aria-describedby={detail} onClick={onClick}
    className="group flex min-h-16 w-full min-w-0 items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-hover focus-visible:bg-hover disabled:opacity-50">
    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line-soft bg-pane text-fg-2">
      {icon}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block break-words text-[15px] font-medium leading-5 text-fg" dir="auto">{name}</span>
      <span id={detail} className="mt-0.5 block break-words text-ui leading-snug text-fg-2">
        <span className="line-clamp-2" title={description} dir="auto">{description}</span>
        {note && <span className="mt-1 block text-xs text-fg-3">{note}</span>}
      </span>
    </span>
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full group-hover:bg-active" title={label}>
      <Action size={21} strokeWidth={1.7} aria-hidden="true" />
    </span>
  </button>
}
