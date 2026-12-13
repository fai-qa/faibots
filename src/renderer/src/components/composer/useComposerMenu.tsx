import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { composerTrigger, type ComposerTrigger } from '@shared/composer-trigger'
import type { Bot } from '@shared/domain'
import { botInactive } from '@shared/bot-availability'
import { editDraft, specialists, type ChatDraft, type BotChoice } from '../../lib/composer-draft'
import { attempt, openBot } from '../../store/actions'
import { useData } from '../../store/data'
import { confirmDialog, openDetails, setDraft, useUi } from '../../store/ui'
import { ComposerMenu, type Suggestion } from './ComposerMenu'
import { peopleMenu } from './PeopleMenu'
import { useDirectory } from './useDirectory'

interface MenuState extends ComposerTrigger {
  personId?: string
}

export function useComposerMenu(input: {
  ref: RefObject<HTMLTextAreaElement | null>
  draft: ChatDraft
  draftKey: string
  conversationId?: string
  members: Bot[]
  group: boolean
}) {
  const { ref, draft, draftKey, members, group, conversationId } = input
  const id = useId()
  const [menu, setMenu] = useState<MenuState>()
  const [highlighted, highlight] = useState(0)
  const editing = useRef(false)
  const paste = useRef<{ start: number; end: number } | undefined>(undefined)
  const composing = useRef(false)
  const directory = useDirectory(!!menu || !!draft.choices?.length)
  const people = useData(s => s.botMap)
  const bots = useData(s => s.bots)
  const conversations = useData(s => s.conversations)
  const lead = members.find(b => b.isPrimary && !botInactive(b)) ?? members.find(b => !botInactive(b))
  const selection = specialists(draft)
  const reset = () => { setMenu(undefined); highlight(0) }
  useEffect(reset, [draftKey])

  const detect = (value: ChatDraft, caret: number) => {
    const trigger = composerTrigger(value.text, caret)
    const valid = trigger?.kind === '@' && !value.literals?.includes(trigger.start) &&
      !value.choices?.some(p => p.start === trigger.start)
    setMenu(valid ? trigger : undefined)
    highlight(0)
  }

  function replace(start: number, end: number, insert: string, choice?: BotChoice, reopen = false) {
    const el = ref.current
    if (!el || el.value !== draft.text) return
    const next = editDraft(draft, draft.text.slice(0, start) + insert + draft.text.slice(end), false, choice)
    // Use the native edit command so Ctrl+Z stays in the textarea's undo chain.
    editing.current = true
    try {
      el.focus({ preventScroll: true })
      el.setSelectionRange(start, end)
      document.execCommand('insertText', false, insert)
    } finally { editing.current = false }
    setDraft(draftKey, next)
    reset()
    if (reopen) detect(next, start + insert.length)
    requestAnimationFrame(() => {
      if (ref.current === el && el.value === next.text) el.setSelectionRange(start + insert.length, start + insert.length)
    })
  }

  const insertAt = () => {
    const el = ref.current
    if (!el) return
    const position = el.selectionStart
    const space = position > 0 && !/\s/.test(draft.text[position - 1] ?? '')
    replace(position, el.selectionEnd, (space ? ' ' : '') + '@', undefined, true)
  }

  function pick(role: BotChoice['role'], bot?: Bot) {
    if (!menu) return
    const token = bot ? '@' + bot.handle : '@everyone'
    replace(menu.start, menu.end, token + ' ', bot ? { kind: 'bot', role, botId: bot.id, start: menu.start, token } : undefined)
  }

  function remove(pick: BotChoice) {
    const end = pick.start + pick.token.length
    replace(pick.start, end + Number(draft.text[end] === ' '), '')
  }

  async function invite(bot: Bot) {
    const info = directory.items.get(bot.id)
    if (!menu || !conversationId || !info) return
    reset()
    const ok = await confirmDialog({ title: `Invite ${bot.name} to this group?`, confirmLabel: 'Invite to group',
      body: `@${bot.handle} will stay in this group until removed. The bot can see group history, notes and shared files, and may reply using ${info.route}. Use Ask once to share just a brief instead.` })
    if (!ok) return
    const changed = await attempt('conv:update', { id: conversationId,
      patch: { botIds: [...members.map(member => member.id), bot.id] },
      invite: { botId: bot.id, revision: info.revision } }, 'Unable to invite this bot.')
    if (changed && useUi.getState().drafts[draftKey] === draft) replace(menu.start, menu.end, '')
  }

  const recent = new Map<string, number>()
  if (menu) for (const chat of conversations) {
    if (chat.kind === 'dm' && chat.botIds[0]) recent.set(chat.botIds[0], chat.lastEntryAt)
  }
  const person = menu?.personId && people.get(menu.personId) || undefined
  const title = person ? `${person.name} · @${person.handle}` : 'Bots'
  const items: Suggestion[] = menu ? peopleMenu({
    query: menu.query, current: person, members, bots, recent, directory: directory.items,
    group, canInvite: !!conversationId, draft, coordinator: lead,
    open: bot => { setMenu({ ...menu, personId: bot?.id }); highlight(0) },
    pick, invite, setup: async bot => {
      reset()
      await openBot(bot.id)
      openDetails('profile', null)
    }
  }) : []
  const active = Math.max(0, Math.min(highlighted, items.length - 1))

  function handleKey(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return true
    if (!menu) return false
    const el = event.currentTarget
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      reset()
      return true
    }
    if (person && (event.key === 'Backspace' || event.key === 'ArrowLeft')) {
      event.preventDefault()
      setMenu({ ...menu, personId: undefined })
      highlight(0)
      return true
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') reset()
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!items.length) { reset(); return false }
      event.preventDefault()
      highlight((active + items.length + (event.key === 'ArrowDown' ? 1 : -1)) % items.length)
      return true
    }
    if (event.key === 'Tab' || event.key === 'Enter') {
      if (event.key === 'Tab' && !items.length) { reset(); return false }
      event.preventDefault()
      const item = items[active]
      if (!item || el.selectionStart !== menu.end || el.selectionEnd !== menu.end) reset()
      else if (!item.unavailable) item.choose()
      return true
    }
    return false
  }

  return {
    selection, lead, people, directory, insertAt, remove, reset, handleKey,
    popup: menu && <ComposerMenu id={id} title={title} items={items} active={active} onHover={highlight}
      empty="No matching bots. Search by name, role or skill."/>,
    inputProps: {
      'aria-controls': menu ? id : undefined, 'aria-autocomplete': 'list' as const,
      'aria-activedescendant': menu && items.length ? id + '-' + active : undefined,
      onPaste(event: React.ClipboardEvent<HTMLTextAreaElement>) {
        const el = event.currentTarget
        const range = { start: el.selectionStart, end: el.selectionEnd }
        paste.current = range
        const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
        // An identical replacement may emit no change event.
        if (text && text === draft.text.slice(range.start, range.end)) {
          setDraft(draftKey, editDraft(draft, draft.text, true, undefined, range))
        }
        reset()
        requestAnimationFrame(() => { if (paste.current === range) paste.current = undefined })
      },
      onChange(event: React.ChangeEvent<HTMLTextAreaElement>) {
        if (editing.current) return
        const element = event.currentTarget
        const input = event.nativeEvent as InputEvent
        const literal = /paste|drop|history|replacement/i.test(input.inputType ?? '')
        const next = editDraft(draft, element.value, literal, undefined, literal ? paste.current : undefined)
        paste.current = undefined
        setDraft(draftKey, next)
        if (literal || composing.current || input.isComposing || element.selectionStart !== element.selectionEnd) reset()
        else detect(next, element.selectionStart)
      },
      onClick(event: React.MouseEvent<HTMLTextAreaElement>) {
        const el = event.currentTarget
        if (el.selectionStart !== el.selectionEnd) reset()
        else detect(draft, el.selectionStart)
      },
      onCompositionStart() { composing.current = true; reset() },
      onCompositionEnd() { composing.current = false },
      onBlur: reset
    }
  }
}
