import { useState } from 'react'
import { useData } from '../../store/data'
import { useUi } from '../../store/ui'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'
import { ConnectorsSection } from '../settings/ConnectorsSection'
import { PluginsTab } from '../settings/PluginsTab'
import { SkillsTab } from '../details/SkillsTab'
import type { Focus } from './resources'

function SkillSetup({ focus, change }: { focus: Extract<Focus, { kind: 'skill' }>; change: (focus: Focus) => void }) {
  const bots = useData(s => s.bots)
  const [selected, select] = useState(focus.botId ?? bots.find(bot => bot.isPrimary)?.id ?? bots[0]?.id)
  const bot = bots.find(b => b.id === selected)
  return <div className="max-w-2xl space-y-3">
    {bots.length > 0 ? <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-0 max-w-sm flex-1 space-y-1 text-xs">Skills for
          <Select value={bot?.id ?? ''} disabled={focus.private} onChange={event => select(event.target.value)}>
            {!bot && <option value="" disabled>Choose a bot</option>}
            {bots.map(b => <option value={b.id} key={b.id}>{b.name} · @{b.handle}</option>)}
          </Select>
        </label>
        {focus.id && <Button size="sm" variant="ghost" onClick={() => change({ kind: 'skill', botId: selected })}>Show all skills</Button>}
      </div>
      {bot ? <><p className="text-ui text-fg-3">{focus.private && 'This skill is private to this bot. '}Use $ in a chat with <bdi>@{bot.handle}</bdi> to select an assigned skill.</p>
        <SkillsTab key={bot.id} bot={bot} focusId={focus.id} /></> :
        <p role="status" className="text-ui">This bot is no longer available. Choose another bot to review its skills.</p>}
    </> : <Button onClick={() => useUi.setState({ newBotOpen: true })}>Create a bot to assign skills</Button>}
  </div>
}

export function Setup({ focus, change }: { focus: Focus; change: (focus: Focus) => void }) {
  switch (focus.kind) {
    case 'connections': return <ConnectorsSection deferSignIn initialTab={focus.tab} />
    case 'app': return <ConnectorsSection deferSignIn initialAppId={focus.id} />
    case 'server': return <ConnectorsSection deferSignIn initialServerId={focus.id} />
    case 'plugin': return <PluginsTab initialPluginId={focus.id} importing={focus.importing} onAssignSkills={() => change({ kind: 'skill' })} />
    case 'skill': return <SkillSetup focus={focus} change={change} />
  }
}
