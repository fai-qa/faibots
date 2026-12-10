export type LibraryFileKind = 'document' | 'sheet' | 'html'

export interface LibraryFile {
  id: string
  name: string
  kind: LibraryFileKind
  conversationId: string
  source: string
  createdAt: number
}

export interface FileCursor {
  at: number
  id: string
}

export interface FileQuery {
  query?: string
  kind?: LibraryFileKind
  before?: FileCursor
}

export interface ContentLibraryInvoke {
  'library:files': { req: FileQuery; res: { items: LibraryFile[]; next?: FileCursor } }
  'library:read-file': { req: { id: string }; res: { file: LibraryFile; body: string } }
}

export const CONTENT_LIBRARY_CHANNELS = ['library:files', 'library:read-file'] as const
