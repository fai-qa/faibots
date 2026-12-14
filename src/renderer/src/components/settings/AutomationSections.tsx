// Background settings, local webhook listener, and the workspace routine list.

import { AlarmClock, CircleCheck, CircleX } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Id } from '@shared/domain'
import { companionFields, companionMode, COMPANION_LABEL, COMPANION_MODES, PAUSE_LABEL, validWebhookPort } from '@shared/background-settings'
import { describeSchedule } from '@shared/routines'
import { invoke } from '../../lib/bridge'
import { upcoming } from '../../lib/format'
import { useAsync } from '../../lib/hooks'
import { openBot, saveSettings } from '../../store/actions'
import { useData } from '../../store/data'
import { openDetails } from '../../store/ui'
import { BotAvatar } from '../avatar/BotAvatar'
import { FaiAvatar } from '../avatar/fai/FaiAvatar'
import { EmptyState } from '../ui/Badge'
import { TextInput } from '../ui/Field'
import { Segmented, SettingRow, Toggle } from '../ui/Toggle'

// ---------------------------------------------------------------------------------------------
// Background & routines
// ---------------------------------------------------------------------------------------------

export function BackgroundSection() {
  const s = useData((st) => st.settings)
  const windows = useData(st => st.appInfo?.platform === 'win32')
  if (!s) return null
  const bg = s.background
  const mode = companionMode(bg)
  return (
    <div className="max-w-[680px] space-y-6">
      <div className="divide-y divide-line-soft rounded-xl border border-line-soft px-4">
        {windows && <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 py-4">
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
            <FaiAvatar size={40} title="fai" className="shrink-0" />
            <div>
              <div className="text-ui font-medium text-fg">{COMPANION_LABEL}</div>
              <p className="mt-0.5 text-[12.5px] text-fg-3" aria-live="polite">
                {mode === 'always' ? 'Keep fai at the screen edge, even when faibots is minimized. Click fai to return to the app or open an active chat.'
                  : mode === 'auto' ? 'fai appears when a bot works or replies. Click to chat, or dismiss the reply when you’re done.'
                  : 'The floating icon is hidden. Your bots and desktop notifications keep their own settings.'}
              </p>
            </div>
          </div>
          <Segmented label={COMPANION_LABEL} options={COMPANION_MODES} value={mode}
            onChange={next => void saveSettings({ background: companionFields(next) })} />
        </div>}
        {windows && <SettingRow title="Reply previews on the desktop" description="Show the opening words of a completed reply in notifications and beside fai. Private project replies stay in the app.">
          <Toggle label="Reply previews on the desktop" checked={bg.activityPreviews !== false}
            onChange={activityPreviews => void saveSettings({ background: { activityPreviews } })} />
        </SettingRow>}
        <SettingRow
          title="Keep running in the tray"
          description="Closing the window hides faibots next to the clock, so routines and webhooks keep working. Quit from the tray icon."
        >
          <Toggle label="Keep running in the tray" checked={bg.keepRunning} onChange={(keepRunning) => void saveSettings({ background: { keepRunning } })} />
        </SettingRow>
        <SettingRow title="Start when you sign in" description="Opens faibots in the tray when you sign in to this computer. Works in the installed app.">
          <Toggle
            label="Start when you sign in"
            checked={bg.openAtLogin}
            disabled={!bg.keepRunning}
            onChange={(openAtLogin) => void saveSettings({ background: { openAtLogin } })}
          />
        </SettingRow>
        <SettingRow title={PAUSE_LABEL} description={<span id="pause-scope">
          Applies to all bots. Scheduled times are skipped, including one-time runs. Work in progress continues.
          Run now and enabled routine webhooks still work. Turn off Accept webhook calls below to stop all incoming webhooks.
        </span>}>
          <Toggle label={PAUSE_LABEL} describedBy="pause-scope" checked={bg.routinesPaused} onChange={routinesPaused => void saveSettings({ background: { routinesPaused } })} />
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

  const selected = Number(port)
  const valid = validWebhookPort(selected)
  const saved = selected === s.webhooks.port
  const savePort = () => {
    if (valid && !saved) void saveSettings({ webhooks: { port: selected } })
  }

  const st = !status.loading && !status.error && status.data?.port === s.webhooks.port && status.data.enabled ? status.data : undefined
  return (
    <section>
      <div className="mb-1 text-ui font-medium text-fg">Webhooks</div>
      <p className="mb-3 text-[12.5px] text-fg-3">
        Local apps and scripts can start a routine or workflow. Enable the listener here, then configure the event in the routine or workflow to get its own address and token. Browser pages cannot call this listener.
      </p>
      <div className="divide-y divide-line-soft rounded-xl border border-line-soft px-4">
        <SettingRow title="Accept webhook calls" description="Listens on 127.0.0.1 only.">
          <Toggle label="Accept webhook calls" checked={s.webhooks.enabled} disabled={!s.webhooks.enabled && !saved}
            onChange={(enabled) => void saveSettings({ webhooks: { enabled } })} />
        </SettingRow>
        <SettingRow title="Port" description="Press Enter or leave the field to save the port.">
          <TextInput
            type="number"
            min={1024}
            max={65535}
            value={port}
            onChange={(e) => setPort(e.target.value)}
            onBlur={savePort}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            aria-label="Webhook port"
            aria-invalid={!valid}
            aria-describedby={!valid ? 'webhook-port-error' : undefined}
            className="!w-[96px] text-right tabular-nums"
            mono
          />
        </SettingRow>
      </div>
      {!valid && <p id="webhook-port-error" role="alert" className="mt-2 text-xs text-danger-fg">
        Use a whole number from 1024 to 65535. The saved port is {s.webhooks.port}.
      </p>}
      {s.webhooks.enabled && !st && <p className="mt-2 text-xs" role="status">{status.error || 'Checking local listener…'}</p>}
      {s.webhooks.enabled && st && (
        <p role="status" className="mt-2 flex items-center gap-1.5 text-[12px]">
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
              <span className="text-danger-fg">{st.error ?? 'Not listening yet.'} Turn Accept webhook calls off and on to retry.</span>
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
