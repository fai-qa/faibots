import clsx from 'clsx'
import { LayoutGrid, Pin, PinOff } from 'lucide-react'
import { useRef, useState } from 'react'
import { useData } from '../../store/data'
import { saveSettings } from '../../store/actions'
import { navigate, useUi } from '../../store/ui'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { workspaceLinks } from './navigation'

export function WorkspaceLinks({ compact }: { compact: boolean }) {
  const current = useUi(s => s.route.kind)
  const hidden = useData(s => s.settings?.hiddenWorkspaceModules) ?? []
  const [picker, setPicker] = useState(false)
  const pendingSave = useRef(Promise.resolve())
  function changePin(kind: string | null) {
    pendingSave.current = pendingSave.current.then(async () => {
      const current = useData.getState().settings?.hiddenWorkspaceModules ?? []
      const hiddenWorkspaceModules = kind === null ? [] : current.includes(kind)
        ? current.filter(item => item !== kind)
        : [...current, kind]
      await saveSettings({ hiddenWorkspaceModules })
    })
  }
  return <section aria-label="Workspace" className="mb-2 border-b border-line-soft pb-2">
    <div className={clsx('flex items-center pb-1 pt-1', compact ? 'justify-center' : 'justify-between px-2')}>
      {!compact && <h2 className="text-[12px] font-semibold text-fg-3">Workspace</h2>}
      <button type="button" title="All workspace modules" aria-label="All workspace modules" aria-haspopup="dialog" onClick={() => setPicker(true)}
        className="flex items-center gap-1 rounded-control px-1.5 py-1.5 text-[12px] text-fg-2 hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus">
        <LayoutGrid size={14} aria-hidden="true" />{!compact && 'All modules'}
      </button>
    </div>
    <div className={clsx('grid gap-0.5', compact ? 'justify-items-center' : 'grid-cols-2')}>
      {workspaceLinks.filter(link => !hidden.includes(link.kind)).map(({ kind, label, icon: Icon }) => <button key={kind} type="button" title={label} aria-label={label}
        aria-current={current === kind ? 'page' : undefined} onClick={() => navigate({ kind })}
        className={clsx('flex items-center gap-2 rounded-control text-[12.5px] font-medium hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus',
          compact ? 'size-9 justify-center' : 'h-9 px-2.5', current === kind ? 'bg-active text-fg' : 'text-fg-2')}>
        <Icon size={15} aria-hidden="true" />{!compact && label}
      </button>)}
    </div>
    {picker && <Dialog title="Workspace modules" description="Open any module or pin it to the sidebar." onClose={() => setPicker(false)} width={430}
      footer={<><Button disabled={!hidden.length} onClick={() => changePin(null)}>Restore default pins</Button>
        <Button variant="primary" onClick={() => setPicker(false)}>Done</Button></>}>
      <ul className="divide-y divide-line-soft">
        {workspaceLinks.map(({ kind, label, icon: Icon }) => {
          const pinned = !hidden.includes(kind)
          const PinIcon = pinned ? Pin : PinOff
          return <li key={kind} className="flex items-center gap-1 py-1">
            <button type="button" onClick={() => { setPicker(false); navigate({ kind }) }}
              aria-label={'Open ' + label} aria-current={current === kind ? 'page' : undefined}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-control px-2 py-2 text-left text-ui font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus">
              <Icon size={16} aria-hidden="true" />{label}
            </button>
            <button type="button" aria-label={'Pin ' + label} aria-pressed={pinned}
              title={(pinned ? 'Unpin ' : 'Pin ') + label} onClick={() => changePin(kind)}
              className="flex items-center gap-1.5 rounded-control px-2 py-2 text-[12px] text-fg-2 hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus">
              <PinIcon size={14} aria-hidden="true" />{pinned ? 'Pinned' : 'Pin'}
            </button>
          </li>
        })}
      </ul>
    </Dialog>}
  </section>
}
