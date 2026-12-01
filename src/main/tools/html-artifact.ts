import { createHash } from 'node:crypto'
import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs'
import { basename, extname, relative, resolve, sep } from 'node:path'
import type { HtmlArtifactSource } from '@shared/html-preview'
import { MAX_HTML_PREVIEW_BYTES } from '@shared/html-preview'
import { isInside } from './paths'

/** Capture reviewed bytes, never a path that the renderer can later dereference. */
export function readHtmlArtifact(path: string, workspace: string): HtmlArtifactSource {
  if (!['.html', '.htm'].includes(extname(path).toLowerCase())) throw new Error('Choose an HTML file (.html or .htm).')
  const root = realpathSync.native(workspace)
  const target = realpathSync.native(path)
  if (!isInside(resolve(path), resolve(workspace)) || !isInside(target, root))
    throw new Error('HTML previews can only include files inside this bot’s workspace.')
  const before = statSync(target)
  if (!before.isFile()) throw new Error('Choose an HTML file, not a folder.')
  if (before.size > MAX_HTML_PREVIEW_BYTES) throw new Error('HTML previews are limited to 1 MiB.')
  const fd = openSync(target, 'r')
  try {
    const opened = fstatSync(fd)
    if (opened.dev !== before.dev || opened.ino !== before.ino || !opened.isFile())
      throw new Error('The file changed while opening. Try previewing it again.')
    const bytes = Buffer.alloc(MAX_HTML_PREVIEW_BYTES + 1)
    let length = 0, count = 0
    do { count = readSync(fd, bytes, length, bytes.length - length, null); length += count }
    while (count > 0 && length < bytes.length)
    const after = fstatSync(fd)
    if (length > MAX_HTML_PREVIEW_BYTES) throw new Error('HTML previews are limited to 1 MiB.')
    if (after.size !== length || opened.size !== after.size || opened.mtimeMs !== after.mtimeMs || realpathSync.native(path) !== target)
      throw new Error('The file changed while reading. Try previewing it again.')
    const content = bytes.subarray(0, length)
    const html = new TextDecoder('utf-8', { fatal: true }).decode(content)
    if (!html.trim() || html.includes('\0')) throw new Error('Choose a nonempty UTF-8 HTML document.')
    return { name: basename(path), sourcePath: relative(root, target).split(sep).join('/'),
      html, sourceSha256: createHash('sha256').update(content).digest('hex') }
  } finally { closeSync(fd) }
}
