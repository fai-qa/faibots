// Snapshot service (first journey, FJ-01/FJ-02): attach note files to a project as sources.
// Owner decisions: notes are md/txt/pdf only and at most 10 MB each (decision b); the source
// records the full SHA-256 (decision j). Sources are attached files: the note is copied into
// the attachment store once, and the project_source row keeps a self-contained identity.

import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { basename, extname } from 'node:path'
import type { Attachment, Id, NoteKind, ProjectSource } from '@shared/domain'
import type { AttachmentStore } from '../contracts'
import type { ProjectRepo, ProjectSourceRepo } from '../store/projects'
import { readSizedFile, safeFileName } from './attachments'

export const MAX_NOTE_BYTES = 10 * 1024 * 1024

const NOTE_EXTENSIONS: Record<string, NoteKind> = { '.md': 'md', '.txt': 'txt', '.pdf': 'pdf' }

export const noteKindFor = (name: string): NoteKind | undefined => NOTE_EXTENSIONS[extname(name).toLowerCase()]

// Project rows record a content identity and name. They have no path column.
export const snapshotName = (name: string, hash: string) => hash.slice(0, 16) + '-' + safeFileName(name)

function checkNote(path: string) {
  if (typeof path !== 'string' || !path) throw new Error('Choose a note file again.')
  const name = basename(path)
  let stat: ReturnType<typeof statSync>
  try { stat = statSync(path) } catch { throw new Error(`${name} could not be read.`) }
  if (!stat.isFile()) throw new Error(`${name} is not a file`)
  if (stat.size > MAX_NOTE_BYTES) throw new Error(`${name} is ${stat.size} bytes. A note must be 10 MB or smaller.`)
  const kind = noteKindFor(name)
  if (!kind) throw new Error(`Notes must be Markdown (.md), plain text (.txt) or PDF (.pdf). ${name} is not supported.`)
  return { path, name, kind, sizeBytes: stat.size }
}

function verifyCopy(attachments: AttachmentStore, { path, name, kind, sizeBytes }: ReturnType<typeof checkNote>) {
  let sha256: string
  try {
    sha256 = createHash('sha256').update(readSizedFile(path, name, sizeBytes)).digest('hex')
  } catch {
    throw new Error(`${name} could not be read or changed. Choose it again.`)
  }
  let attachment: Attachment | undefined
  try { [attachment] = attachments.ingest([path]) }
  catch { throw new Error(`Could not copy ${name}. Check file access and available disk space.`) }
  if (!attachment) throw new Error(`Could not copy ${name}. Choose it again.`)
  if (attachment.sha256 !== sha256 || attachment.sizeBytes !== sizeBytes) {
    throw new Error(`${name} changed while it was being attached. Choose it again.`)
  }
  // A damaged copy may belong to a chat. Never replace it or publish a source
  // that the project reader cannot locate and verify after a restart.
  const mismatch = () => new Error(`Could not verify the saved copy of ${name}. Try attaching a copy with a different name.`)
  if (basename(attachment.path) !== snapshotName(name, sha256)) throw mismatch()
  let saved: Buffer
  try { saved = attachments.read(attachment, sizeBytes) } catch { throw mismatch() }
  if (saved.length !== sizeBytes || createHash('sha256').update(saved).digest('hex') !== sha256) throw mismatch()
  return { attachmentId: attachment.id, name, sha256, sizeBytes, kind }
}

export interface SnapshotService {
  /**
   * Validate the selection, verify each copy, then publish the batch atomically.
   * A failed copy or write can leave unreferenced attachment bytes for reconciliation.
   * Never delete the shared content store to undo a project operation.
   */
  attach(projectId: Id, paths: string[], libraryItemId?: Id): ProjectSource[]
}

export function createSnapshotService(deps: {
  attachments: AttachmentStore
  projects: ProjectRepo
  projectSources: ProjectSourceRepo
}): SnapshotService {
  return {
    attach(projectId, paths, libraryItemId) {
      if (!deps.projects.get(projectId)) throw new Error('Project not found')
      if (!Array.isArray(paths) || !paths.length) throw new Error('Pick at least one note file')
      if (libraryItemId !== undefined && paths.length !== 1) throw new Error('Choose one file for a new revision.')
      const selection = paths.map(checkNote)
      const verified = selection.map(note => ({ projectId, libraryItemId, ...verifyCopy(deps.attachments, note) }))
      return deps.projectSources.insertMany(verified)
    }
  }
}
