import { ArrowLeft } from 'lucide-react'
import { matchingCommands, type Command } from '../../commands/registry'
import type { ComposerTrigger } from '@shared/composer-trigger'
import type { Suggestion } from './ComposerMenu'

export interface CommandTrigger extends ComposerTrigger {
  folder?: string
  prefix?: string
}

/** Only an explicitly opened submenu consumes spaces. Normal text, pasted
 * commands, URLs and paths still use the conservative trigger grammar. */
export function filterWithin(menu: CommandTrigger, value: string, caret: number): CommandTrigger | undefined {
  if (!menu.folder || !menu.prefix || !value.startsWith(menu.prefix, menu.start)) return
  const start = menu.start + menu.prefix.length
  if (caret < start || caret - start > 96 || !/^[\p{L}\p{M}\p{N} _-]*$/u.test(value.slice(start, caret))) return
  if (caret !== value.length && !/\s/.test(value[caret]!)) return
  return { ...menu, end: caret, query: value.slice(start, caret) }
}

export function actionMenu(commands: Command[], menu: CommandTrigger, open: (command?: Command) => void,
  activate: (command: Command) => void): Suggestion[] {
  const items: Suggestion[] = matchingCommands(commands, menu.query, menu.folder).map(command => {
    const Icon = command.icon
    return {
      id: command.id, title: command.title, icon: <Icon size={18}/>,
      detail: command.detail, badge: !menu.folder && command.slug ? '/' + command.slug : command.badge,
      next: !!command.children, unavailable: command.unavailable,
      choose: () => command.children ? open(command) : activate(command)
    }
  })
  if (menu.folder && (!menu.query || items.length)) items.push({
    id: 'back', title: 'All commands', icon: <ArrowLeft size={17}/>, detail: 'Return to the main menu', choose: () => open()
  })
  return items
}
