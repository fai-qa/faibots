import clsx from 'clsx'
import { navigate, useUi } from '../../store/ui'
import { workspaceLinks } from './navigation'

export function WorkspaceLinks({ compact }: { compact: boolean }) {
  const current = useUi(s => s.route.kind)
  return <section aria-label="Workspace" className="mb-2 border-b border-line-soft pb-2">
    {!compact && <h2 className="px-2.5 pb-1 pt-2 text-[12px] font-semibold text-fg-3">Workspace</h2>}
    <div className={clsx('grid gap-0.5', compact ? 'justify-items-center' : 'grid-cols-2')}>
      {workspaceLinks.map(({ kind, label, icon: Icon }) => <button key={kind} type="button" title={label} aria-label={label}
        aria-current={current === kind ? 'page' : undefined} onClick={() => navigate({ kind })}
        className={clsx('flex items-center gap-2 rounded-control text-[12.5px] font-medium hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus',
          compact ? 'size-9 justify-center' : 'h-9 px-2.5', current === kind ? 'bg-active text-fg' : 'text-fg-2')}>
        <Icon size={15} aria-hidden="true" />{!compact && label}
      </button>)}
    </div>
  </section>
}
