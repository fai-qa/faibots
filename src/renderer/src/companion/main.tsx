import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Plus, X } from 'lucide-react'
import { MiniChat } from './MiniChat'
import { useDockDrag } from './useDockDrag'
import type { CompanionBridge, CompanionItem, CompanionSnapshot } from '@shared/activity-companion'
import { FaiAvatar } from '../components/avatar/fai/FaiAvatar'
import { useTheme } from '../lib/theme'
import '@fontsource-variable/inter'
import '../index.css'
import './style.css'

const api = (window as Window & { faiCompanion?: CompanionBridge }).faiCompanion
const phaseLabel: Record<CompanionItem['phase'], string> = { reading: 'Reading', thinking: 'Thinking', typing: 'Writing', tool: 'Working', waiting: 'Waiting', finished: 'Replied', recent:'Chat' }

function Companion() {
  const [snapshot, update] = useState<CompanionSnapshot>({ items: [] })
  useTheme(snapshot.theme ?? 'system')
  const [chosen, choose] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [composing, setComposing] = useState(false)
  useEffect(() => {
    if (!blocked) return
    const timer = setTimeout(() => setBlocked(false), 4000)
    return () => clearTimeout(timer)
  }, [blocked])
  const launcher = useRef<HTMLButtonElement>(null)
  const drag = useDockDrag(api)
  const previouslyOpen = useRef(false)
  useEffect(() => {
    if (!snapshot.chat && previouslyOpen.current) launcher.current?.focus()
    previouslyOpen.current = !!snapshot.chat
  }, [snapshot.chat?.key])
  useEffect(() => {
    if (!api) return
    let active = true, pushed = false
    const off = api.subscribe(value => { pushed = true; update(value) })
    void api.state().then(value => { if (active && !pushed) update(value) }).catch(() => {})
    return () => { active = false; off() }
  }, [])
  const drafting = !!snapshot.chat?.draft
  const item = drafting ? undefined : snapshot.items.find(i => i.key === (snapshot.chat?.key ?? chosen)) ?? snapshot.items[0]
  if ((!item && !snapshot.pinned && !drafting) || !api) return null
  const label = blocked ? 'Try again' : drafting ? 'New chat' : item ? phaseLabel[item.phase] : 'Ready'
  const request = (result: Promise<boolean>) => void result.then(ok => setBlocked(!ok)).catch(() => setBlocked(true))
  const open = () => {
    if (snapshot.chat) void api.back().catch(() => {})
    else if (item) void api.open(item.key).catch(() => {})
    else request(api.openPrimary())
  }
  const advance = () => { if (item) choose(snapshot.items[(snapshot.items.indexOf(item) + 1) % snapshot.items.length]!.key) }
  const wide = snapshot.items.some(i => i.detail || i.phase === 'finished')
  const description = item?.detail ?? item?.preview ?? (item?.phase === 'finished' ? 'Reply ready' : label)
  const action = snapshot.chat ? 'Back to fai launcher' : item ? `Open ${item.name}'s chat, ${label.toLowerCase()}`
    : blocked ? 'Compact chat unavailable. Try again or check notifications for fai.' : 'Open compact chat with fai'
  const dismissLabel = snapshot.pinned ? 'Dismiss activity' : 'Dismiss companion'
  return <main aria-label="fai activity companion" data-edge={snapshot.dock?.side ?? 'right'} className={wide ? 'expanded' : undefined}>
    {snapshot.chat && <MiniChat key={snapshot.chat.key} chat={snapshot.chat} api={api} dismissLabel={dismissLabel} onComposing={setComposing}/>}
    {!snapshot.chat && wide && item && <button className="detail" onClick={open} aria-label={`${item.name}, ${description}. Open chat`}>
      <span className="heading">{item.name}{item.phase === 'finished' && !!item.unread && <span className="count" aria-label={`${item.unread} unread messages`}>{item.unread > 99 ? '99+' : item.unread}</span>}</span>
      <span className="excerpt" aria-live="polite">{description}</span>
    </button>}
    <div className="pill" style={{transform:'translateY('+(snapshot.dock?.offset ?? 0)+'px)'}}>
    <button ref={launcher} className="activity" {...drag.handlers} onClick={e=>{if (!drag.ignoreClick(e.detail)) open()}}
      aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Home"
      aria-description="Drag to move fai. Alt and arrow keys move it between edges or up and down. Alt and Home centers its height."
      aria-expanded={!!snapshot.chat} aria-label={action}
      title={`${action}\nDrag or use Alt + arrows to move\nRight-click to change when fai appears`}>
      <FaiAvatar size={44} state={!item || item.phase === 'finished' || item.phase === 'recent' ? 'idle' : item.phase} title="fai" />
      <span className="identity">fai</span>
      {item && !wide && item.name.toLowerCase() !== 'fai' && <span className="specialist" title={item.name}>{item.name}</span>}
      <span className="status" data-phase={item?.phase ?? 'idle'} aria-live="polite"><i />{label}</span>
    </button>
    <div className="actions">
      {!snapshot.chat && item && snapshot.items.length > 1 && <button className="next" onClick={advance} title={`Next activity · ${snapshot.items.length} active`} aria-label="Show next activity">{snapshot.items.indexOf(item)+1}/{snapshot.items.length}<ChevronRight size={9} /></button>}
      <button className="add" disabled={drafting || composing} aria-label="New chat in popup"
        title={composing && !drafting ? 'Send or clear your reply before starting a new chat'
          : blocked ? 'Check notifications for fai to use compact chat' : 'New chat with fai in this popup'}
        onClick={() => request(api.newChat())}><Plus size={16} /></button>
      {!item && !drafting && <button className="next" aria-label="Hide fai on desktop" title="Hide fai · Bring back from View → Show fai on desktop" onClick={() => void api.hide().catch(() => {})}><X size={15}/></button>}
      {!snapshot.chat && item && (item.phase === 'recent' || item.phase === 'finished') && <button className="next" aria-label={dismissLabel} title={dismissLabel} onClick={()=>void api.dismiss(item.key)}><X size={13}/></button>}
    </div>
    </div>
  </main>
}
createRoot(document.getElementById('root')!).render(<Companion />)
