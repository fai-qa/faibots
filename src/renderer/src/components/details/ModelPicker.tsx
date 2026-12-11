// Compact forms in Profile and chat both open the same per-bot route editor.
import { useState } from 'react'
import type { Bot } from '@shared/domain'
import { useData } from '../../store/data'
import { openSettings } from '../../store/ui'
import { routeLabel, type ModelSetupIssue } from '../../lib/providers'
import { Button } from '../ui/Button'
import { BotModelDialog } from './BotModelChooser'

export function ModelSetupPrompt({ bot, issue }: { bot: Bot; issue: ModelSetupIssue }) {
  const [picking, setPicking] = useState(false)
  return <div className="text-[12.5px] text-fg-2">
    {issue.message}{' '}
    <button type="button" className="font-medium text-accent-fg underline underline-offset-2"
      onClick={() => issue.target === 'providers' ? openSettings('providers') : setPicking(true)}>{issue.action}</button>
    {picking && <BotModelDialog members={[bot]} onClose={() => setPicking(false)} />}
  </div>
}

export function ModelPicker({ bot }: { bot: Bot }) {
  const providers = useData(s => s.providers)
  const [open, setOpen] = useState(false)
  return <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-soft p-3">
    <div className="min-w-0"><span className="text-[12.5px] font-semibold text-fg">Model</span>
      <p className="break-all text-xs text-fg-3">{routeLabel(bot.model, providers)}</p></div>
    <Button size="sm" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>Choose model</Button>
    {open && <BotModelDialog members={[bot]} onClose={() => setOpen(false)} />}
  </div>
}
