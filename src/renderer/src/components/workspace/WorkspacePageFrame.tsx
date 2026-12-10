import type { ReactNode } from 'react'

export function WorkspacePageFrame({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section aria-label={title} className="flex h-full min-w-0 flex-1 flex-col bg-pane">
    <header className="drag flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-line-soft px-5">
      <h1 className="text-[15px] font-semibold text-fg">{title}</h1>
      {action && <div className="no-drag flex items-center gap-2">{action}</div>}
    </header>
    <div className="scroll-y min-h-0 flex-1"><div className="mx-auto w-full max-w-[1100px] space-y-5 px-4 py-5 sm:px-7">{children}</div></div>
  </section>
}
