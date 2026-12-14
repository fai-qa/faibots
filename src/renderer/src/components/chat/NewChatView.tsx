// "To:" bar: pick one bot for a 1:1 chat, several for a group, or type a name to create a bot.
// The group is created when you send the first message (or press "Create group chat").

import clsx from 'clsx'
import { Plus, Users, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { MAX_GROUP_BOTS, type Bot, type Id } from '@shared/domain'
import { availabilityIssue, botInactive } from '@shared/bot-availability'
import { upsertConversation, useData } from '../../store/data'
import { goBack, navigate, setDraft, useUi, type Draft } from '../../store/ui'
import { attempt, createBot, createGroup, sendMessage } from '../../store/actions'
import { joinNames } from '../../lib/format'
import { BotAvatar } from '../avatar/BotAvatar'
import { Button, IconButton } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { Composer } from '../composer/Composer'

type Option = { kind: 'bot'; bot: Bot } | { kind: 'create'; name: string }

export function NewChatView() {
  const bots = useData((s) => s.bots)
  const botMap = useData((s) => s.botMap)
  const target = useUi(s => s.newChatTarget)
  const picked = target?.ids ?? []
  const setPicked = (update: (ids: Id[]) => Id[]) => useUi.setState(s => ({
    newChatTarget: { ids: update(s.newChatTarget?.ids ?? []), name: s.newChatTarget?.name ?? '' }
  }))
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState<number | null>(null)
  const groupName = target?.name ?? ''
  const setGroupName = (name: string) => useUi.setState({ newChatTarget: { ids: picked, name } })
  const [starting, setCreating] = useState(false)
  const adding = useRef(false)
  const [creatingBot, setCreatingBot] = useState(false)
  const openingDraft = useUi(s => s.openingDraft)
  const creating = starting || !!openingDraft || creatingBot
  const inputRef = useRef<HTMLInputElement>(null)

  const pickedBots = picked.map((id) => botMap.get(id)).filter((b): b is Bot => !!b)
  const recipientIssue = picked.map(id => availabilityIssue(botMap.get(id))).find(Boolean)
  const q = query.trim().toLowerCase()
  const unavailableMatch = q && bots.find(bot => botInactive(bot) &&
    (bot.name.toLowerCase() === q || bot.handle === q.replace(/^@/, '')))
  // Enter must not silently substitute a similar name for an unavailable exact match.
  const active = highlight ?? (unavailableMatch ? -1 : 0)
  const options: Option[] = useMemo(() => {
    const list: Option[] = bots
      .filter((b) => !botInactive(b) && !picked.includes(b.id))
      .filter((b) => !q || `${b.name} ${b.handle} ${b.label}`.toLowerCase().includes(q))
      .sort((a, b) => Number(a.hidden) - Number(b.hidden) || Number(b.isPrimary) - Number(a.isPrimary) || a.name.localeCompare(b.name))
      .map((bot) => ({ kind: 'bot', bot }))
    if (q && !unavailableMatch && !bots.some((b) => b.name.toLowerCase() === q)) list.push({ kind: 'create', name: query.trim() })
    return list
  }, [bots, picked, q, query, unavailableMatch])

  const close = () => {
    if (!useUi.getState().drafts['new-chat'] && !creating) useUi.setState({ newChatTarget: undefined })
    if (useUi.getState().back.length) goBack()
    else navigate({ kind: 'home' })
  }
  const tooMany = picked.length > MAX_GROUP_BOTS

  const choose = async (o: Option) => {
    if (creating || adding.current) return
    if (o.kind === 'bot') setPicked((p) => [...p, o.bot.id])
    else {
      // Repeated Enter can arrive before the new bot reaches the directory.
      adding.current = true
      setCreatingBot(true)
      try {
        const bot = await createBot(o.name)
        if (!bot || !inputRef.current) return
        setPicked((p) => [...p, bot.id])
      } finally {
        adding.current = false
        setCreatingBot(false)
      }
    }
    setQuery('')
    setHighlight(null)
    inputRef.current?.focus()
  }

  const openDmWith = async (bot: Bot) => {
    const conv = await attempt('conv:open-dm', { botId: bot.id }, "Couldn't open the chat.")
    if (conv) upsertConversation(conv)
    return conv
  }

  const start = async (draft?: Draft, team?: import('@shared/team').TeamRequest) => {
    const unavailable = () => picked.some(id => availabilityIssue(useData.getState().botMap.get(id)))
    if (creating || !pickedBots.length || tooMany || unavailable()) return false
    setCreating(true)
    let accepted = false
    if (draft) useUi.setState(s => {
      const drafts = { ...s.drafts }
      delete drafts['new-chat']
      return { drafts, openingDraft: draft }
    })
    try {
      const conv = pickedBots.length === 1 ? await openDmWith(pickedBots[0]!) : await createGroup(picked, groupName.trim() || undefined)
      if (!conv || unavailable()) {
        // A selected recipient may have been paused or removed while opening the chat.
        return false
      }
      navigate({ kind: 'conversation', id: conv.id })
      if (draft && !await sendMessage(conv, draft, pickedBots, team)) {
        if (useUi.getState().drafts[conv.id]) return false
        setDraft(conv.id, draft)
      }
      accepted = true
      if (draft || !useUi.getState().drafts['new-chat']) useUi.setState({ newChatTarget: undefined })
      return true
    } finally {
      if (draft) useUi.setState(s => ({
        openingDraft: undefined,
        drafts: accepted ? s.drafts : { 'new-chat': draft, ...s.drafts }
      }))
      setCreating(false)
    }
  }

  const composerPlaceholder =
    pickedBots.length === 0 ? 'Pick who to talk to first' : pickedBots.length === 1 ? `Message ${pickedBots[0]!.name}` : `Message ${joinNames(pickedBots.map((b) => b.name))}`

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-pane" aria-label="New chat">
      <header className="drag flex h-[52px] shrink-0 items-center gap-3 border-b border-line-soft px-4">
        <h1 className="flex-1 text-[14px] font-semibold text-fg">New chat</h1>
        <IconButton icon={X} label="Close new chat" onClick={close} />
      </header>

      <div className="border-b border-line-soft px-4 py-2.5">
        <div className="mx-auto flex max-w-[820px] flex-wrap items-center gap-1.5" role="group" aria-label="Recipients" onClick={() => inputRef.current?.focus()}>
          <span className="mr-1 text-ui font-medium text-fg-3">To:</span>
          {picked.map(id => {
            const b = botMap.get(id)
            if (!b) return (
              <button key={id} type="button" className="flex h-7 items-center gap-1 rounded-full bg-hover px-2 text-[12.5px] text-fg-2"
                aria-label="Remove deleted bot" onClick={() => setPicked(p => p.filter(x => x !== id))}>
                Deleted bot <X size={12} />
              </button>
            )
            return (
              <span key={b.id} className={`bot-${b.avatar.color} inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-bot-soft pl-1 pr-1.5 text-[12.5px] font-medium text-bot-fg`}>
                <BotAvatar bot={b} size={20} />
                <span className="truncate">{b.name}</span>
                {botInactive(b) && <span className="shrink-0">({b.availability})</span>}
                <button type="button" aria-label={`Remove ${b.name}`} onClick={() => setPicked((p) => p.filter((x) => x !== b.id))} className="rounded-full p-0.5 hover:bg-hover">
                  <X size={12} />
                </button>
              </span>
            )
          })}
          <input
            ref={inputRef}
            readOnly={creatingBot}
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setHighlight(null)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || adding.current) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setHighlight(Math.min(active + 1, options.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setHighlight(Math.max(active - 1, 0))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                const o = options[active]
                if (q && o) void choose(o)
                else if (!q && pickedBots.length) useUi.setState((s) => ({ focusComposer: s.focusComposer + 1 }))
              } else if (e.key === 'Backspace' && !query && picked.length) {
                setPicked((p) => p.slice(0, -1))
              } else if (e.key === 'Escape') {
                e.preventDefault()
                close()
              }
            }}
            placeholder={picked.length ? 'Add another bot' : 'Start a chat with…'}
            aria-label="Start a chat with"
            className="h-7 min-w-[160px] flex-1 bg-transparent text-ui text-fg outline-none placeholder:text-fg-4"
          />
        </div>
      </div>

      <div className="scroll-y min-h-0 flex-1">
        <div className="mx-auto max-w-[820px] px-4 py-3">
          {recipientIssue && (
            <p role="status" className="mb-3 text-[12.5px] text-warn-fg">{recipientIssue} You can also remove the recipient above.</p>
          )}
          {picked.length >= 2 && (
            <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-line-soft bg-sunken p-3">
              <label className="min-w-[220px] flex-1">
                <span className="mb-1.5 block text-[12.5px] font-medium text-fg-2">Group name</span>
                <TextInput value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder={joinNames(pickedBots.map((b) => b.name))} />
              </label>
              <Button variant="primary" icon={Users} disabled={creating || tooMany || !!recipientIssue} onClick={() => void start()}>
                Create group chat
              </Button>
              {tooMany && <p className="w-full text-[12px] text-danger-fg">A group can have up to {MAX_GROUP_BOTS} bots.</p>}
              <p className="w-full text-[12px] text-fg-3">Group chats run every member on each message, so they use more of your model budget than a 1:1 chat.</p>
            </div>
          )}
          {picked.length === 1 && !q && !recipientIssue && (
            <div className="mb-4 flex items-center gap-3 rounded-xl border border-line-soft bg-sunken p-3">
              <span className="flex-1 text-[12.5px] text-fg-2">Add more bots to make a group, or open the 1:1 chat.</span>
              <Button variant="primary" onClick={() => void start()} disabled={creating}>
                Open chat
              </Button>
            </div>
          )}

          <div className="px-1 pb-1.5 text-[12px] font-semibold text-fg-3">Available bots</div>
          {unavailableMatch && <p role="status" className="px-2 py-2 text-[12.5px] text-fg-2">{availabilityIssue(unavailableMatch)}</p>}
          <div role="listbox" aria-label="Available bots" className="flex flex-col gap-px">
            {options.map((o, i) =>
              o.kind === 'bot' ? (
                <button
                  key={o.bot.id}
                  type="button"
                  role="option"
                  aria-selected={i === active && !!q}
                  onClick={() => void choose(o)}
                  onMouseEnter={() => setHighlight(i)}
                  className={clsx('flex items-center gap-3 rounded-[10px] px-2 py-1.5 text-left', i === active && q ? 'bg-hover' : 'hover:bg-hover')}
                >
                  <BotAvatar bot={o.bot} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className={`bot-${o.bot.avatar.color} block truncate text-ui font-medium text-bot-fg`}>{o.bot.name}</span>
                    <span className="block truncate text-[12px] text-fg-3">{o.bot.label || o.bot.description || `@${o.bot.handle}`}</span>
                  </span>
                  {o.bot.hidden && <span className="text-2xs text-fg-4">Hidden</span>}
                  <span className="text-2xs text-fg-4">{picked.length ? 'Add to group chat' : ''}</span>
                </button>
              ) : (
                <button
                  key="create"
                  disabled={creating}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  onClick={() => void choose(o)}
                  onMouseEnter={() => setHighlight(i)}
                  className={clsx('flex items-center gap-3 rounded-[10px] px-2 py-1.5 text-left', i === active ? 'bg-hover' : 'hover:bg-hover')}
                >
                  <span className="flex size-[30px] items-center justify-center rounded-[30%] border border-dashed border-line-strong text-fg-3">
                    <Plus size={15} />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-ui font-medium text-fg">{picked.length ? `Add “${o.name}” as a new Bot` : `Create “${o.name}” Bot`}</span>
                    <span className="block text-[12px] text-fg-3">Starts without app connections</span>
                  </span>
                </button>
              )
            )}
          </div>
          {options.length === 0 && !unavailableMatch && <p className="px-2 py-3 text-[12.5px] text-fg-3">No matching Bots</p>}
          {!q && <p className="px-2 pt-3 text-[12px] text-fg-4">Type a name to create a Bot.</p>}
        </div>
      </div>

      <Composer
        draftKey="new-chat"
        placeholder={composerPlaceholder}
        members={pickedBots}
        allowEveryone={pickedBots.length > 1}
        disabled={!pickedBots.length || creating || tooMany || !!recipientIssue}
        autoFocus={false}
        onSend={start}
      />
    </section>
  )
}
