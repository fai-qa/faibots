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
  const item = snapshot.items.find(i => i.key === (snapshot.chat?.key ?? chosen)) ?? snapshot.items[0]
  if (!item || !api) return null
  const label = phaseLabel[item.phase]
  const open = () => { void (snapshot.chat ? api.back() : api.open(item.key)).catch(() => {}) }
  const advance = () => choose(snapshot.items[(snapshot.items.indexOf(item) + 1) % snapshot.items.length]!.key)
  const wide = snapshot.items.some(i => i.detail || i.phase === 'finished')
  const description = item.detail ?? item.preview ?? (item.phase === 'finished' ? 'Reply ready' : label)
  return <main aria-label="fai activity companion" data-edge={snapshot.dock?.side ?? 'right'} className={wide ? 'expanded' : undefined}>
    {snapshot.chat && <MiniChat key={snapshot.chat.key} chat={snapshot.chat} api={api}/>}
    {!snapshot.chat && wide && <button className="detail" onClick={open} aria-label={`${item.name}, ${description}. Open chat`}>
      <span className="heading">{item.name}{item.phase === 'finished' && !!item.unread && <span className="count" aria-label={`${item.unread} unread messages`}>{item.unread > 99 ? '99+' : item.unread}</span>}</span>
      <span className="excerpt" aria-live="polite">{description}</span>
    </button>}
    <div className="pill" style={{transform:'translateY('+(snapshot.dock?.offset ?? 0)+'px)'}}>
    <button ref={launcher} className="activity" {...drag.handlers} onClick={e=>{if (!drag.ignoreClick(e.detail)) open()}}
      aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown Alt+Home"
      aria-description="Drag to move fai. Alt and arrow keys move it between edges or up and down. Alt and Home centers its height."
      aria-expanded={!!snapshot.chat} aria-label={snapshot.chat ? 'Back to fai launcher' : `Open ${item.name}'s chat, ${label.toLowerCase()}`} title={`${item.name} · ${label}\nOpen compact chat · Drag to move\nAlt + arrows to reposition`}>
      <FaiAvatar size={44} state={item.phase === 'finished' || item.phase === 'recent' ? 'idle' : item.phase} title="fai" />
      <span className="identity">fai</span>
      {!wide && item.name.toLowerCase() !== 'fai' && <span className="specialist" title={item.name}>{item.name}</span>}
      <span className="status" data-phase={item.phase} aria-live="polite"><i />{label}</span>
    </button>
    <div className="actions">
      {!snapshot.chat && snapshot.items.length > 1 && <button className="next" onClick={advance} title={`Next activity · ${snapshot.items.length} active`} aria-label="Show next activity">{snapshot.items.indexOf(item)+1}/{snapshot.items.length}<ChevronRight size={9} /></button>}
      <button className="add" aria-label="New chat in full app" title="New chat in full app" onClick={() => { void api.newChat().catch(() => {}) }}><Plus size={16} /></button>
      {!snapshot.chat && (item.phase === 'recent' || item.phase === 'finished') && <button className="next" aria-label="Dismiss companion" title="Dismiss companion" onClick={()=>void api.dismiss(item.key)}><X size={13}/></button>}
    </div>
    </div>
  </main>
}
createRoot(document.getElementById('root')!).render(<Companion />)
