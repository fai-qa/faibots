// Background settings, local webhook listener, and the workspace routine list.

import { AlarmClock, CircleCheck, CircleX } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Id } from '@shared/domain'
import { describeSchedule } from '@shared/routines'
import { invoke } from '../../lib/bridge'
import { upcoming } from '../../lib/format'
import { useAsync } from '../../lib/hooks'
import { openBot, saveSettings } from '../../store/actions'
import { useData } from '../../store/data'
import { openDetails } from '../../store/ui'
import { BotAvatar } from '../avatar/BotAvatar'
import { EmptyState } from '../ui/Badge'
import { TextInput } from '../ui/Field'
import { SettingRow, Toggle } from '../ui/Toggle'

// ---------------------------------------------------------------------------------------------
// Background & routines
// ---------------------------------------------------------------------------------------------

export function BackgroundSection() {
  const s = useData((st) => st.settings)
  const windows = useData(st => st.appInfo?.platform === 'win32')
  if (!s) return null
  const bg = s.background
  return (
    <div className="max-w-[680px] space-y-6">
      <div className="divide-y divide-line-soft rounded-xl border border-line-soft px-4">
        {windows && <SettingRow title="Desktop activity companion" description="Click the floating fai to read and reply in a compact chat. After a reply, fai stays available until you dismiss it.">
          <Toggle label="Desktop activity companion" checked={bg.activityCompanion !== false}
            onChange={activityCompanion => void saveSettings({ background: { ...bg, activityCompanion } })} />
        </SettingRow>}
        {windows && bg.activityCompanion !== false && <SettingRow title="Reply previews on the desktop" description="Briefly show the opening words of a completed reply beside fai. Private project replies stay in the app.">
          <Toggle label="Reply previews on the desktop" checked={bg.activityPreviews !== false}
            onChange={activityPreviews => void saveSettings({ background: { ...bg, activityPreviews } })} />
        </SettingRow>}
        <SettingRow
          title="Keep running in the tray"
          description="Closing the window hides faibots next to the clock, so routines and webhooks keep working. Quit from the tray icon."
        >
          <Toggle label="Keep running in the tray" checked={bg.keepRunning} onChange={(keepRunning) => void saveSettings({ background: { ...bg, keepRunning } })} />
        </SettingRow>
        <SettingRow title="Start when you sign in" description="Opens faibots in the tray when you sign in to this computer. Works in the installed app.">
          <Toggle
            label="Start when you sign in"
            checked={bg.openAtLogin}
            disabled={!bg.keepRunning}
            onChange={(openAtLogin) => void saveSettings({ background: { ...bg, openAtLogin } })}
          />
        </SettingRow>
        <SettingRow title="Pause all routines" description="Skip scheduled routine runs and pause new workflow webhook runs. Run now and routine webhooks remain available.">
          <Toggle label="Pause all routines" checked={bg.routinesPaused} onChange={(routinesPaused) => void saveSettings({ background: { ...bg, routinesPaused } })} />
        </SettingRow>
      </div>

      <WebhookSettings />
      <AllRoutines />
    </div>
  )
}

function WebhookSettings() {
  const s = useData((st) => st.settings)!
  const status = useAsync(() => invoke('routines:webhook-status', undefined), [s.webhooks.enabled, s.webhooks.port])
  const [port, setPort] = useState(String(s.webhooks.port))
  useEffect(() => setPort(String(s.webhooks.port)), [s.webhooks.port])
  // The server starts a moment after the setting saves; look again shortly after.
  useEffect(() => {
    const t = setTimeout(() => status.reload(), 600)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.webhooks.enabled, s.webhooks.port])

  const savePort = () => {
    const n = Math.round(Number(port))
    if (n === s.webhooks.port) return
    void saveSettings({ webhooks: { ...s.webhooks, port: n } })
  }

  const st = status.data
  return (
    <section>
      <div className="mb-1 text-ui font-medium text-fg">Webhooks</div>
      <p className="mb-3 text-[12.5px] text-fg-3">
        Local apps and scripts can start a routine or workflow. Enable the listener here, then configure the event in the routine or workflow to get its own address and token. Browser pages cannot call this listener.
      </p>
      <div className="divide-y divide-line-soft rounded-xl border border-line-soft px-4">
        <SettingRow title="Accept webhook calls" description="Listens on 127.0.0.1 only.">
          <Toggle label="Accept webhook calls" checked={s.webhooks.enabled} onChange={(enabled) => void saveSettings({ webhooks: { ...s.webhooks, enabled } })} />
        </SettingRow>
        <SettingRow title="Port" description="Change it if another app already uses this one.">
          <TextInput
            type="number"
            min={1024}
            max={65535}
            value={port}
            onChange={(e) => setPort(e.target.value)}
            onBlur={savePort}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            aria-label="Webhook port"
            className="!w-[96px] text-right tabular-nums"
            mono
          />
        </SettingRow>
      </div>
      {s.webhooks.enabled && st && (
        <p className="mt-2 flex items-center gap-1.5 text-[12px]">
          {st.listening ? (
            <>
              <CircleCheck size={13} className="text-success-fg" />
              <span className="text-fg-2">
                Listening on <code className="font-mono">http://127.0.0.1:{st.port}</code>
              </span>
            </>
          ) : (
            <>
              <CircleX size={13} className="text-danger-fg" />
              <span className="text-danger-fg">{st.error ?? 'Not listening yet.'}</span>
            </>
          )}
        </p>
      )}
    </section>
  )
}

function AllRoutines() {
  const botMap = useData((st) => st.botMap)
  const versions = useData((st) => st.versions.routines)
  const total = Object.values(versions).reduce((a, b) => a + b, 0)
  const routines = useAsync(() => invoke('routines:list', {}), [total])
  const list = routines.data ?? []
  const go = (botId: Id) => {
    void openBot(botId).then(() => openDetails('routines'))
  }
  return (
    <section>
      <div className="mb-1 text-ui font-medium text-fg">All routines</div>
      <p className="mb-3 text-[12.5px] text-fg-3">Every task your bots run on their own. Create and edit them in a bot's Routines tab, or ask a bot in its chat.</p>
      {list.length === 0 ? (
        <EmptyState icon={AlarmClock} title="No routines yet">
          Open a bot, then its Routines tab.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line-soft rounded-xl border border-line-soft">
          {list.map((r) => {
            const bot = botMap.get(r.botId)
            return (
              <li key={r.id}>
                <button type="button" onClick={() => go(r.botId)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-hover">
                  {bot && <BotAvatar bot={bot} size={24} />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-ui font-medium text-fg">{r.name}</span>
                    <span className="block truncate text-[12px] text-fg-3">
                      {bot?.name ?? 'A bot'} · {describeSchedule(r.schedule)}
                    </span>
                  </span>
                  <span className="shrink-0 text-[12px] text-fg-3">
                    {r.schedule.kind === 'manual' ? 'When started' : r.enabled && r.nextRunAt ? `Next ${upcoming(r.nextRunAt)}` : 'Off'}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
