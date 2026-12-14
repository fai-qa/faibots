import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { AppSettings } from '@shared/domain'
import type { SettingsRepo, Store } from '../contracts'
import { pinWorkspace } from '../routines/acceptance'
import { HANDLE_PATTERN, RESERVED_HANDLE } from './bots'
import type { Db } from './db'

const normalized = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
const rootId = (path: string) => createHash('sha256').update(normalized(path)).digest('hex')

/** Windows treats a single leading slash as absolute on the *current* drive.
 * Persist only a drive-qualified path or a complete UNC share. */
export function validWorkspaceRoot(root: string): boolean {
  if (typeof root !== 'string' || root.includes('\0') || !isAbsolute(root)) return false
  if (process.platform !== 'win32') return true
  const path = root.replaceAll('/', '\\')
  if (/^[a-z]:\\/i.test(path)) return true
  const [, , host, share] = path.split('\\')
  const valid = (part?: string) => !!part && !/[<>:"|?*]|[. ]$/u.test(part)
  return path.startsWith('\\\\') && valid(host) && valid(share)
}

/** Snapshot the pre-upgrade association exactly once, before creating any new bot.
 * One SQLite statement preserves unrelated settings and does no filesystem I/O.
 * In particular, the empty map on a fresh install must survive a restart. */
export function rememberWorkspaceOwners(db: Db, settings: SettingsRepo) {
  if (settings.get().workspaceOrigins !== undefined) return
  // Reserve the writer before reading the configured root. Another opener may
  // already have performed the upgrade while this connection was waiting.
  db.exec('begin immediate')
  try {
    // A scalar subquery can lose its JSON subtype in the SQLite build bundled
    // with Electron. Mark the object explicitly or the map is stored as text.
    db.prepare(`update settings set data = json_set(data, '$.workspaceOrigins',
      json_object('root', ?, 'handles', json((select json_group_object(id, handle) from bots))))
      where id = 1 and json_type(data, '$.workspaceOrigins') is null`).run(rootId(settings.get().workspaceRoot))
    db.exec('commit')
  } catch (error) {
    db.exec('rollback')
    throw error
  }
}

/** A display name, current handle, imported profile or recycled name cannot
 * claim an existing folder. New folders are outside the legacy handle grammar. */
export function workspaceFor(settings: AppSettings, id: string): string {
  const { workspaceRoot, workspaceOrigins } = settings
  if (!validWorkspaceRoot(workspaceRoot)) throw new Error('Choose an absolute workspace folder in Settings.')
  if (workspaceOrigins && (!workspaceOrigins.handles || typeof workspaceOrigins.handles !== 'object' || Array.isArray(workspaceOrigins.handles)))
    throw new Error('The saved bot folders could not be verified. Check the workspace in Settings.')
  if (workspaceOrigins?.root === rootId(workspaceRoot) && Object.hasOwn(workspaceOrigins.handles, id)) {
    const handle = workspaceOrigins.handles[id]!
    if (typeof handle !== 'string' || !HANDLE_PATTERN.test(handle) || RESERVED_HANDLE.test(handle) ||
        Object.values(workspaceOrigins.handles).filter(value => value === handle).length !== 1)
      throw new Error('The original bot folder is ambiguous. Choose another workspace folder in Settings.')
    return join(workspaceRoot, handle)
  }
  // Only the digest becomes a path component, including for older non-UUID ids.
  const key = createHash('sha256').update(id).digest('hex').slice(0, 32)
  return join(workspaceRoot, 'bot.' + key)
}

/** A link at the bot directory itself would redirect all automatic permissions.
 * Accept an owner-selected root but require its direct, unredirected child. */
export function checkedWorkspace(path: string): string {
  try {
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info || (info.isDirectory() && !info.isSymbolicLink())) {
      const expected = join(pinWorkspace(dirname(path)), basename(path))
      if (!info || normalized(pinWorkspace(path)) === normalized(expected)) return expected
    }
  } catch { /* Don't include local paths or unexpected OS messages. */ }
  throw new Error('The bot folder is unavailable or redirected. Check the workspace folder in Settings.')
}

/** Keep queued work and late permissions attached to the same folder. Once
 * invalidated, a turn must stop even if the owner switches the root back. */
export function pinBotWorkspace({ settings, bots }: Pick<Store, 'settings' | 'bots'>, id: string, snapshot = settings.get()) {
  if (!bots.get(id)) throw new Error('Bot not found.')
  const path = workspaceFor(snapshot, id)
  const canonical = checkedWorkspace(path)
  let valid = true
  const current = () => {
    if (valid) {
      try {
        valid = !!bots.get(id) && workspaceFor(settings.get(), id) === path && checkedWorkspace(path) === canonical
      } catch { valid = false }
    }
    return valid
  }
  return { path, canonical, current }
}
