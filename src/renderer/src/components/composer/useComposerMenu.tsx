import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { composerTrigger } from '@shared/composer-trigger'
import { composerCommands, type ComposerCommands } from '../../commands/composer'
import type { Command } from '../../commands/registry'
import { useActiveOption } from '../../commands/useActiveOption'
import { useCommandResources } from '../../commands/useCommandResources'
import { actionMenu, filterWithin, type CommandTrigger } from './ActionMenu'
import type { Bot, Skill } from '@shared/domain'
import type { DirectoryItem } from '@shared/team'
import { botInactive } from '@shared/bot-availability'
import { editDraft, specialists, type ChatDraft, type BotChoice, type SkillChoice } from '../../lib/composer-draft'
import { attempt, openBot, reportError } from '../../store/actions'
import { invoke } from '../../lib/bridge'
import { useData } from '../../store/data'
import { confirmDialog, navigate, openDetails, setDraft, useUi } from '../../store/ui'
import { ComposerMenu, type Suggestion } from './ComposerMenu'
import { peopleMenu } from './PeopleMenu'
import { useDirectory } from './useDirectory'
import { skillIssue, skillMenu, skillTargets, skillToken, useAssignedSkills } from './SkillMenu'

interface MenuState extends CommandTrigger {
  personId?: string
  allSkills?: boolean
}

// Routes can unmount the composer. Keep selection with that exact draft, without
// persisting more text or carrying offsets into a different chat or newer edit.
const carets = new WeakMap<ChatDraft, [number, number, 'forward' | 'backward' | 'none']>()

export function useComposerMenu(input: {
  ref: RefObject<HTMLTextAreaElement | null>
  draft: ChatDraft
  draftKey: string
  conversationId?: string
  members: Bot[]
  group: boolean
  commands: Pick<ComposerCommands, 'attach' | 'capture' | 'visual' | 'onShare' | 'full'>
}) {
  const { ref, draft, draftKey, members, group, conversationId } = input
  const id = useId()
  const [menu, setMenu] = useState<MenuState>()
  const editing = useRef(false)
  const pendingCaret = useRef<ChatDraft | undefined>(undefined)
  const paste = useRef<{ start: number; end: number } | undefined>(undefined)
  const composing = useRef(false)
  const usingSkills = menu?.kind === '$' || !!draft.skills?.length
  const directory = useDirectory(menu?.kind === '@' || usingSkills || !!draft.choices?.length)
  const resources = useCommandResources(menu?.kind === '/')
  const people = useData(s => s.botMap)
  const bots = useData(s => s.bots)
  const conversations = useData(s => s.conversations)
  const lead = members.find(b => b.isPrimary && !botInactive(b)) ?? members.find(b => !botInactive(b))
  const selection = specialists(draft)
  const targets = usingSkills ? skillTargets(draft, members, lead, people, menu?.start ?? draft.text.length) : []
  const nearest = menu?.kind === '$' && !menu.allSkills ?
    draft.choices?.filter(p => p.role !== 'reference' && p.start < menu.start).at(-1) : undefined
  const focused = nearest ? targets.filter(bot => bot.id === nearest.botId) : targets
  const data = useAssignedSkills(usingSkills, targets)
  const problem = draft.skills?.length && (data.failed || directory.error) ? 'Could not verify your skills.' :
    skillIssue(draft, targets, directory.items, data.lists)
  const pending = useRef<symbol | undefined>(undefined)
  const reset = () => { pending.current = undefined; setMenu(undefined) }
  useEffect(reset, [draftKey])
  useLayoutEffect(() => {
    const el = ref.current
    const saved = useUi.getState().drafts[draftKey]
    if (!saved?.text || !el || el.value !== saved.text) return
    const position = carets.get(saved)
    if (position) el.setSelectionRange(...position)
    else el.setSelectionRange(el.value.length, el.value.length)
  }, [draftKey, ref])
  // Commit the native replacement's caret with the matching render. A later
  // animation frame can otherwise undo the user's next click or Select All.
  useLayoutEffect(() => {
    const next = pendingCaret.current
    pendingCaret.current = undefined
    if (!next || next !== draft || ref.current?.value !== next.text) return
    const position = carets.get(next)
    if (position) ref.current.setSelectionRange(...position)
  }, [draft, ref])

  const detect = (value: ChatDraft, caret: number) => {
    const trigger = (menu && filterWithin(menu, value.text, caret)) ?? composerTrigger(value.text, caret)
    const valid = trigger?.kind === '/' || (trigger?.kind === '$' && !value.skills?.some(p => p.start === trigger.start)) ||
      (trigger?.kind === '@' && !value.literals?.includes(trigger.start) &&
      !value.choices?.some(p => p.start === trigger.start))
    const expanded = trigger?.kind === '$' && menu?.allSkills && trigger.start === menu.start
    setMenu(valid ? expanded ? { ...trigger, allSkills: true } : trigger : undefined)
  }

  function replace(start: number, end: number, insert: string, choice?: BotChoice | SkillChoice, reopen = false) {
    const el = ref.current
    if (!el || el.value !== draft.text) return
    const next = editDraft(draft, draft.text.slice(0, start) + insert + draft.text.slice(end), false, choice, { start, end })
    // Use the native edit command so Ctrl+Z stays in the textarea's undo chain.
    editing.current = true
    try {
      el.focus({ preventScroll: true })
      el.setSelectionRange(start, end)
      document.execCommand('insertText', false, insert)
    } finally { editing.current = false }
    carets.set(next, [start + insert.length, start + insert.length, 'none'])
    pendingCaret.current = next
    setDraft(draftKey, next)
    reset()
    if (reopen) detect(next, start + insert.length)
  }

  const insertTrigger = (kind: '@' | '$') => {
    const el = ref.current
    if (!el) return
    const position = el.selectionStart
    const space = position > 0 && !/\s/.test(draft.text[position - 1] ?? '')
    replace(position, el.selectionEnd, (space ? ' ' : '') + kind, undefined, true)
  }

  function pick(role: BotChoice['role'], bot?: Bot) {
    if (!menu) return
    const token = bot ? '@' + bot.handle : '@everyone'
    replace(menu.start, menu.end, token + ' ', bot ? { kind: 'bot', role, botId: bot.id, start: menu.start, token } : undefined)
  }

  async function pickSkill(bot: Bot, skill: Skill, item: DirectoryItem) {
    if (!menu || pending.current) return
    const requested = Symbol()
    pending.current = requested
    const current = () => pending.current === requested && useUi.getState().drafts[draftKey] === draft &&
      ref.current?.value === draft.text && ref.current.selectionStart === menu.end && ref.current.selectionEnd === menu.end
    try {
      const choice = await invoke('skills:prepare', { botId: bot.id, revision: item.revision,
        skillId: skill.id, name: skill.name, updatedAt: skill.updatedAt })
      if (!current()) return
      const token = skillToken(skill)
      replace(menu.start, menu.end, token + ' ', { kind: 'skill', start: menu.start, token, selection: choice,
        specialist: selection.some(job => job.botId === bot.id), updatedAt: skill.updatedAt })
    } catch (error) {
      if (current()) {
        reportError(error, 'Could not select this skill.')
        data.retry()
        directory.retry()
      }
    } finally { if (pending.current === requested) pending.current = undefined }
  }

  function remove(pick: BotChoice | SkillChoice) {
    if (pick.kind === 'skill' && !draft.text.startsWith(pick.token, pick.start)) {
      setDraft(draftKey, { ...draft, skills: draft.skills?.filter(item => item !== pick) })
      return
    }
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
  const insert = (text: string, discover = false) => {
    if (menu) replace(menu.start, menu.end, text, undefined, discover)
  }
  function openFolder(command?: Command) {
    if (!menu) return
    if (!command?.slug) { insert('/', true); return }
    const prefix = '/' + command.slug + ' '
    insert(prefix)
    setMenu({ kind: '/', start: menu.start, end: menu.start + prefix.length, folder: command.id, prefix, query: '' })
  }
  function activate(command: Command) {
    if (!menu || !command.run || command.unavailable) return
    command.run()
    if (command.keepOpen) return
    // Template and delegate commands already replaced the trigger in this event.
    if (useUi.getState().drafts[draftKey] === draft) insert('')
  }
  const commands = menu?.kind === '/' ? composerCommands({ ...resources, ...input.commands, lead, insert }) : []
  const title = menu?.kind === '/' ? commands.find(c => c.id === menu.folder)?.title ?? 'Commands' :
    menu?.kind === '$' ? (focused.length === 1 ? 'Skills for @' + focused[0]!.handle : 'Skills for this message') :
    person ? `${person.name} · @${person.handle}` : 'Bots'
  const items: Suggestion[] = menu?.kind === '/' ? actionMenu(commands, menu, openFolder, activate) :
    menu?.kind === '$' ? skillMenu({ query: menu.query, draft, directory: directory.items, targets: focused, data,
      expand: nearest && targets.length > focused.length ? () => setMenu({ ...menu, allSkills: true }) : undefined,
      pick: (bot, skill, item) => void pickSkill(bot, skill, item),
      manage: async (bot, tools) => {
        insert('')
        if (!conversationId || !members.some(member => member.id === bot.id)) await openBot(bot.id)
        openDetails(tools ? 'tools' : 'skills', bot.id)
      },
      discover: () => { insert(''); navigate({ kind: 'marketplace', browse: 'Skills' }) }
    }) : menu ? peopleMenu({
    query: menu.query, current: person, members, bots, recent, directory: directory.items,
    group, canInvite: !!conversationId, draft, coordinator: lead,
    open: bot => { setMenu({ ...menu, personId: bot?.id }) },
    pick, invite, setup: async bot => {
      reset()
      await openBot(bot.id)
      openDetails('profile', null)
    }
  }) : []
  const { active, highlight } = useActiveOption(items, JSON.stringify([draftKey, menu]))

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
    if (menu.folder && !menu.query && (event.key === 'Backspace' || event.key === 'ArrowLeft')) {
      event.preventDefault()
      openFolder()
      return true
    }
    if (person && (event.key === 'Backspace' || event.key === 'ArrowLeft')) {
      event.preventDefault()
      setMenu({ ...menu, personId: undefined })
      return true
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End') reset()
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!items.length) { reset(); return false }
      event.preventDefault()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      highlight(active < 0 ? (direction === 1 ? 0 : items.length - 1) : (active + items.length + direction) % items.length)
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
    selection, lead, people, directory, insertAt: () => insertTrigger('@'), insertSkill: () => insertTrigger('$'),
    problem, retrySkills: () => { directory.retry(); data.retry() }, remove, reset, handleKey,
    popup: menu && <ComposerMenu id={id} title={title} items={items} active={active} onHover={highlight}
      empty={menu.kind === '/' ? 'No matching commands. Press Escape to keep writing.' : 'No matching bots. Search by name, role or skill.'}/>,
    inputProps: {
      'aria-controls': menu ? id : undefined, 'aria-autocomplete': 'list' as const,
      'aria-activedescendant': menu && active >= 0 ? id + '-' + active : undefined,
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
        // A click in a pasted command cannot turn it into a menu action.
        if (el.selectionStart !== el.selectionEnd || composerTrigger(draft.text, el.selectionStart)?.kind !== '@') reset()
        else detect(draft, el.selectionStart)
      },
      onCompositionStart() { composing.current = true; reset() },
      onCompositionEnd() { composing.current = false },
      onBlur(event: React.FocusEvent<HTMLTextAreaElement>) {
        const el = event.currentTarget
        if (el.value === draft.text && !editing.current) carets.set(draft, [el.selectionStart, el.selectionEnd, el.selectionDirection])
        reset()
      }
    }
  }
}
