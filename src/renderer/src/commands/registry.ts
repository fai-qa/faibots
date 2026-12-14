import type { LucideIcon } from 'lucide-react'
import { directorySearch } from '../lib/composer-draft'

interface CommandInfo {
  id: string
  title: string
  detail: string
  icon: LucideIcon
  /** Names are for discovery only. A dynamic title is never parsed to dispatch a resource. */
  slug?: string
  keywords?: string
  badge?: string
  hint?: string
  unavailable?: string
}

export type Action = CommandInfo & { run: () => void; children?: never; keepOpen?: boolean }
export type Command = Action | (CommandInfo & { children: Action[]; run?: never })
export type CommandModule<Context> = (context: Context) => Command[]

/** Only application modules contribute actions. Imported names, descriptions and
 * examples remain data. Registration conflicts fail before a command can run. */
export function commandIndex<T>(context: T, modules: readonly CommandModule<T>[]): Command[] {
  const ids = new Set<string>()
  const slugs = new Set<string>()
  const add = (command: Command) => {
    if (!command.id || ids.has(command.id)) throw new Error('Duplicate or empty command ID')
    ids.add(command.id)
    if (command.slug) {
      if (slugs.has(command.slug)) throw new Error('Duplicate command shortcut')
      slugs.add(command.slug)
    }
  }
  const commands = modules.flatMap(contribute => contribute(context))
  for (const command of commands) {
    add(command)
    command.children?.forEach(add)
  }
  return commands
}

export function matchingCommands(commands: Command[], query: string, parent?: string): Command[] {
  const q = directorySearch(query)
  const options = parent ? commands.find(cmd => cmd.id === parent)?.children ?? [] :
    q ? commands.flatMap(command => [command, ...command.children ?? []]) : commands
  if (!q) return options
  const words = q.split(' ')
  const matches = []
  for (const item of options) {
    const key = directorySearch(item.slug ?? '')
    const title = directorySearch(item.title)
    const about = directorySearch([item.keywords, item.detail, item.badge].join(' '))
    const score = key === q ? 0 : title === q ? 1 : key.startsWith(q) ? 2 : title.startsWith(q) ? 3 :
      title.includes(q) ? 4 : words.every(word => (key + ' ' + title + ' ' + about).includes(word)) ? 5 : 6
    if (score < 6) matches.push({ score, item })
  }
  // Common guidance such as "Review input" can match every saved item.
  // When the full resource name matches, keep only it and any namesakes.
  const found = parent && matches.some(hit => hit.score < 2) ? matches.filter(hit => hit.score < 2) : matches
  return found.sort((a, b) => a.score - b.score).map(hit => hit.item)
}
