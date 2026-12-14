// read_file, list_dir, write_file, edit_file. Inside the bot's workspace they run without asking;
// elsewhere they follow the tool's resolved permission (default ask). Reads are also free inside
// the folders of skills the bot can use, so it can open a skill's resource files.

import { isUtf8 } from 'node:buffer'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, sep } from 'node:path'
import { z } from 'zod'
import type { ToolContext, ToolResult } from '../../contracts'
import { defineTool, errorResult, textResult } from '../define'
import { isReallyInside, resolveToolPath } from '../paths'
import { readHtmlArtifact } from '../html-artifact'

const DEFAULT_LINE_LIMIT = 2000
const MAX_LINE_CHARS = 2000
const MAX_TEXT_BYTES = 10 * 1024 * 1024
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_DIR_ENTRIES = 500
const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp'
}

export interface FileToolDeps {
  homeDir: string
  /** Folders of the skills this bot can use. */
  skillDirsForBot(botId: string): string[]
}

const where = (p: string, ctx: ToolContext, homeDir: string) => resolveToolPath(p, ctx.workspaceDir, homeDir)
const inWorkspace = (path: string, ctx: ToolContext) => isReallyInside(path, ctx.workspaceDir)

// Only for a refusal before any change. A write error may still have changed the file.
function refuse(message: string): ToolResult {
  return { ...errorResult(message), outcome: 'denied', refusedBeforeRun: true }
}

function readText(path: string, label: string, size: number): string | ToolResult {
  const tooLarge = () => refuse(`${label} exceeds the 10 MiB text limit. Choose a smaller file.`)
  if (size > MAX_TEXT_BYTES) return tooLarge()
  const bytes = readFileSync(path)
  if (bytes.length > MAX_TEXT_BYTES) return tooLarge()
  // Decoding invalid bytes would silently replace them on the next save. Keep
  // a real signature and literal replacement characters in valid UTF-8 input.
  if (bytes.includes(0) || !isUtf8(bytes))
    return refuse(`${label} looks binary or uses a different encoding. For text, save a separate UTF-8 copy and try again.`)
  return bytes.toString('utf8')
}

const countLines = (text: string) => (text === '' ? 0 : text.split(/\r?\n/).length)

// Expand paths only for local work and review. A relative request or ~ should
// never introduce the owner's account or network folder into a model response.
const labelFor = (input: { path: string }) => input.path.trim() || '.'

function fileFailure(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  switch (code) {
    case 'ENOENT': return 'The file or folder no longer exists.'
    case 'ENOTDIR': return 'A folder in the requested path is a file.'
    case 'EACCES': case 'EPERM': return 'Access to this file or folder was denied.'
    case 'EBUSY': return 'Another application is using the file. Close it and check again.'
    case 'ENOSPC': return 'The drive has no space left. Free up space and check the file.'
    default: return 'The file operation failed. Check the location and access permissions.'
  }
}

function fileTool<S extends z.ZodType>(spec: Parameters<typeof defineTool<S>>[0]) {
  return defineTool<S>({
    ...spec,
    async execute(input, ctx) {
      try { return await spec.execute(input, ctx) }
      // Keep a thrown error for the action journal. A failed write may have had an effect.
      catch (error) { throw new Error(fileFailure(error)) }
    }
  })
}

export function fileTools(deps: FileToolDeps) {
  const readable = (path: string, ctx: ToolContext) =>
    inWorkspace(path, ctx) || deps.skillDirsForBot(ctx.bot.id).some((dir) => isReallyInside(path, dir))

  const readFile = fileTool({
    name: 'read_file',
    description:
      'Read a text file (or an image) from the user\'s computer. Relative paths start at your workspace. ' +
      `Returns up to ${DEFAULT_LINE_LIMIT} lines; use offset and limit for long files.`,
    schema: z.object({
      path: z.string().min(1).describe('File path; relative paths start at your workspace, ~ is the home folder'),
      offset: z.number().int().min(1).optional().describe('First line to return (1-based)'),
      limit: z.number().int().min(1).max(10_000).optional().describe('How many lines to return')
    }),
    source: 'builtin',
    defaultPermission: 'ask',
    autoAllowedInWorkspace: true,
    activityLabel: 'Reading a file',
    summarize: (input, ctx) => `Read ${input.path.startsWith('skill://') ? input.path : where(input.path, ctx, deps.homeDir)}`,
    autoAllow: (input, ctx) => {
      const path = input.path.startsWith('skill://') ? ctx.skillResource?.(input.path) : where(input.path, ctx, deps.homeDir)
      return !!path && readable(path, ctx)
    },
    async execute(input, ctx) {
      if (input.path.startsWith('skill://')) {
        // Only live, listed relative files of a selected skill can be resolved.
        // A stale reference never falls back to a similarly named local path.
        try {
          const path = ctx.skillResource?.(input.path)
          if (path && readable(path, ctx)) return readContent(path, input.path, input)
        } catch { /* Do not echo the private location. */ }
        return { ...errorResult('This supporting file is unavailable. Select the assigned skill again.'), outcome: 'denied', refusedBeforeRun: true }
      }
      const path = where(input.path, ctx, deps.homeDir)
      try {
        const virtual = ctx.readProjectNote?.(relative(ctx.workspaceDir, path).split(sep).join('/'))
        if (virtual !== undefined) return showText(labelFor(input), virtual, input.offset, input.limit)
      } catch {
        return { ...errorResult('The project source could not be read. Check the source and your access.'), outcome: 'denied' }
      }
      return readContent(path, labelFor(input), input)
    }
  })

  function readContent(path: string, label: string, input: { offset?: number; limit?: number }): ToolResult {
    if (!existsSync(path)) return errorResult(`${label} does not exist.`)
    const stat = statSync(path)
    if (stat.isDirectory()) return errorResult(`${label} is a folder; use list_dir.`)
    if (!stat.isFile()) return refuse(`${label} is not a regular file.`)

    const imageType = IMAGE_TYPES[extname(path).toLowerCase()]
    if (imageType) {
      if (stat.size > MAX_IMAGE_BYTES) return errorResult(`${label} is an image of ${stat.size} bytes; the limit is ${MAX_IMAGE_BYTES}.`)
      return {
        content: [
          { type: 'text', text: `Image ${label} (${stat.size} bytes)` },
          { type: 'image', mediaType: imageType, dataBase64: readFileSync(path).toString('base64') }
        ]
      }
    }
    const text = readText(path, label, stat.size)
    return typeof text === 'string' ? showText(label, text, input.offset, input.limit) : text
  }

  function showText(path: string, text: string, offset?: number, limit?: number) {
    const lines = text.replace(/^﻿/, '').split(/\r?\n/)
    const start = (offset ?? 1) - 1
    if (start >= lines.length && lines.length > 0) return errorResult(`${path} has only ${lines.length} lines.`)
    const slice = lines.slice(start, start + (limit ?? DEFAULT_LINE_LIMIT))
      .map((line) => (line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}… (line cut)` : line))
    const end = start + slice.length
    const header = end < lines.length || start > 0
      ? `${path} (lines ${start + 1}-${end} of ${lines.length})`
      : `${path} (${lines.length} lines)`
    return textResult(`${header}\n${slice.join('\n')}`)
  }

  const listDir = fileTool({
    name: 'list_dir',
    description: 'List the files and folders in a folder. Relative paths start at your workspace; "." is the workspace itself.',
    schema: z.object({ path: z.string().min(1).describe('Folder path') }),
    source: 'builtin',
    defaultPermission: 'ask',
    autoAllowedInWorkspace: true,
    activityLabel: 'Looking through files',
    summarize: (input, ctx) => `List ${where(input.path, ctx, deps.homeDir)}`,
    autoAllow: (input, ctx) => readable(where(input.path, ctx, deps.homeDir), ctx),
    async execute(input, ctx) {
      const path = where(input.path, ctx, deps.homeDir)
      if (path === ctx.workspaceDir) mkdirSync(path, { recursive: true })
      const label = labelFor(input)
      if (!existsSync(path)) return errorResult(`${label} does not exist.`)
      if (!statSync(path).isDirectory()) return errorResult(`${label} is a file. Use read_file.`)
      const entries = readdirSync(path, { withFileTypes: true })
        .map((e) => {
          if (e.isDirectory()) return { name: `${e.name}/`, dir: true }
          let size = ''
          try {
            size = ` (${statSync(join(path, e.name)).size} bytes)`
          } catch {
            // broken link or no access
          }
          return { name: `${e.name}${size}`, dir: false }
        })
        .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
      if (entries.length === 0) return textResult(`${label} is empty.`)
      const shown = entries.slice(0, MAX_DIR_ENTRIES).map((e) => e.name)
      const more = entries.length > MAX_DIR_ENTRIES ? `\n… and ${entries.length - MAX_DIR_ENTRIES} more` : ''
      return textResult(`${label}\n${shown.join('\n')}${more}`)
    }
  })

  const writeFile = fileTool({
    name: 'write_file',
    description: 'Create or overwrite a text file with the given content. Missing folders are created. Relative paths start at your workspace.',
    schema: z.object({
      path: z.string().min(1).describe('File path'),
      content: z.string().describe('The complete new content of the file')
    }),
    source: 'builtin',
    defaultPermission: 'ask',
    autoAllowedInWorkspace: true,
    activityLabel: 'Writing a file',
    summarize: (input, ctx) => {
      const path = where(input.path, ctx, deps.homeDir)
      return `${existsSync(path) ? 'Overwrite' : 'Create'} ${path} (${countLines(input.content)} lines)`
    },
    autoAllow: (input, ctx) => inWorkspace(where(input.path, ctx, deps.homeDir), ctx),
    async execute(input, ctx) {
      const path = where(input.path, ctx, deps.homeDir)
      if (existsSync(path) && statSync(path).isDirectory()) return errorResult(`${labelFor(input)} is a folder.`)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, input.content, 'utf8')
      const receipt = `Wrote ${countLines(input.content)} lines (${Buffer.byteLength(input.content)} bytes) to`
      return textResult(`${receipt} ${labelFor(input)}.`, { fileReceipt: `${receipt} ${path}.` })
    }
  })

  const editFile = fileTool({
    name: 'edit_file',
    description:
      'Replace exact text in a UTF-8 text file up to 10 MiB. old_text must match the file exactly (including spaces) and be unique, ' +
      'unless replace_all is true. Read the file first.',
    schema: z.object({
      path: z.string().min(1).describe('File path'),
      old_text: z.string().min(1).describe('Exact text to find'),
      new_text: z.string().describe('Replacement text'),
      replace_all: z.boolean().optional().describe('Replace every occurrence instead of exactly one')
    }),
    source: 'builtin',
    defaultPermission: 'ask',
    autoAllowedInWorkspace: true,
    activityLabel: 'Editing a file',
    summarize: (input, ctx) => {
      const path = where(input.path, ctx, deps.homeDir)
      const preview = input.old_text.length > 80 ? `${input.old_text.slice(0, 80)}…` : input.old_text
      return `Edit ${path}: replace ${input.replace_all ? 'every' : 'one'} "${preview}"`
    },
    autoAllow: (input, ctx) => inWorkspace(where(input.path, ctx, deps.homeDir), ctx),
    async execute(input, ctx) {
      const path = where(input.path, ctx, deps.homeDir)
      const label = labelFor(input)
      const stat = statSync(path, { throwIfNoEntry: false })
      if (!stat?.isFile()) return refuse(`${label} is not a file. Check its location and try again.`)
      if (IMAGE_TYPES[extname(path).toLowerCase()]) return refuse(`${label} is an image. Choose a UTF-8 text file.`)
      if ([input.old_text, input.new_text].some(value => /[\0\ud800-\udfff]/u.test(value)))
        return refuse('Use complete text characters without null bytes.')
      const original = readText(path, label, stat.size)
      if (typeof original !== 'string') return original

      let oldText = input.old_text
      let newText = input.new_text
      // Models write \n; Windows files often use \r\n.
      if (!original.includes(oldText) && original.includes('\r\n') && !oldText.includes('\r\n')) {
        oldText = oldText.replace(/\n/g, '\r\n')
        newText = newText.replace(/\r?\n/g, '\r\n')
      }
      if (oldText === newText) return refuse('old_text and new_text are the same.')
      const parts = original.split(oldText)
      const count = parts.length - 1
      if (!count) return refuse(`old_text was not found in ${label}. Read the file and copy the text exactly.`)
      if (count > 1 && !input.replace_all)
        return refuse(`old_text appears ${count} times in ${label}. Include more surrounding text, or set replace_all.`)
      // split counts disjoint matches. For a single edit also reject aa in aaa.
      if (!input.replace_all && original.indexOf(oldText, parts[0]!.length + 1) !== -1)
        return refuse(`old_text has overlapping matches in ${label}. Include more surrounding text.`)
      // Bound the result in bytes before expanding replacements. Keep $ patterns literal.
      if (Buffer.byteLength(original) + count * (Buffer.byteLength(newText) - Buffer.byteLength(oldText)) > MAX_TEXT_BYTES)
        return refuse('The edited file would exceed the 10 MiB text limit. Choose a smaller replacement.')
      const updated = parts.join(newText)
      writeFileSync(path, updated, 'utf8')
      const receipt = `Replaced ${count} occurrence${count > 1 ? 's' : ''} in`
      return textResult(`${receipt} ${label}.`, { fileReceipt: `${receipt} ${path}.` })
    }
  })

  const previewHtml = fileTool({
    name: 'preview_html',
    description: 'Publish an immutable visual preview of an HTML file in your workspace. Call after writing a self-contained page. Inline CSS and JavaScript work offline; external assets and APIs are blocked. Later edits require a new preview.',
    schema: z.object({ path: z.string().min(1).describe('HTML file inside your workspace') }),
    source: 'builtin', defaultPermission: 'ask', autoAllowedInWorkspace: true,
    activityLabel: 'Preparing a visual preview',
    isAvailable: ctx => !ctx.projectResultTrigger,
    summarize: input => `Preview HTML file ${input.path}`,
    autoAllow: (input, ctx) => inWorkspace(where(input.path, ctx, deps.homeDir), ctx),
    async execute(input, ctx) {
      if (ctx.signal.aborted || !ctx.publishHtmlPreview) return errorResult('A preview cannot be published in this turn.')
      let snapshot
      try {
        snapshot = readHtmlArtifact(where(input.path, ctx, deps.homeDir), ctx.workspaceDir)
      } catch (error) {
        return errorResult(error instanceof Error && !('code' in error) ? error.message : fileFailure(error))
      }
      if (!ctx.publishHtmlPreview(snapshot)) return errorResult('The preview was not published. This turn is no longer available.')
      return textResult(`Published an offline preview of ${snapshot.sourcePath}. The owner can open Preview HTML in this conversation. This preview is a saved snapshot.`)
    }
  })
  // Both operations need fresh permission and current bytes. A missing file
  // has no external effect to reconcile when the owner supplies it later.
  readFile.requiresLiveRead = true
  previewHtml.requiresLiveRead = true
  return [readFile, listDir, writeFile, editFile, previewHtml]
}
