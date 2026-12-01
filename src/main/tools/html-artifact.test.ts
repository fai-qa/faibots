import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readHtmlArtifact } from './html-artifact'
import { MAX_HTML_PREVIEW_BYTES } from '@shared/html-preview'

const roots: string[] = []
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'faibots-artifact-')); roots.push(root)
  const workspace = join(root, 'workspace'); mkdirSync(workspace)
  return { root, workspace, page: join(workspace, 'index.html') }
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
describe('workspace HTML artifact snapshots', () => {
  it('retains exact self-contained bytes and immutable revisions after edit or deletion', () => {
    const { workspace, page } = fixture()
    writeFileSync(page, '<button>One</button>')
    const first = readHtmlArtifact(page, workspace)
    writeFileSync(page, '<button>Two</button>')
    const second = readHtmlArtifact(page, workspace)
    rmSync(page)
    expect(first.html).toBe('<button>One</button>')
    expect(first.sourcePath).toBe('index.html')
    expect(second.sourceSha256).not.toBe(first.sourceSha256)
    expect(() => readHtmlArtifact(page, workspace)).toThrow()
  })
  it('refuses traversal and a workspace junction to files outside the workspace', () => {
    const { root, workspace } = fixture()
    const outside = join(root, 'outside'); mkdirSync(outside)
    const page = join(outside, 'secret.html'); writeFileSync(page, '<p>private</p>')
    symlinkSync(outside, join(workspace, 'linked'), 'junction')
    expect(() => readHtmlArtifact(page, workspace)).toThrow(/workspace/)
    expect(() => readHtmlArtifact(join(workspace, '..', 'outside', 'secret.html'), workspace)).toThrow(/workspace/)
    expect(() => readHtmlArtifact(join(workspace, 'linked', 'secret.html'), workspace)).toThrow(/workspace/)
  })
  it('bounds bytes and rejects empty, invalid UTF-8, binary and non-HTML inputs', () => {
    const { workspace, page } = fixture()
    for (const bytes of ['', '\0binary', Buffer.from([0xff, 0xff]), 'é'.repeat(MAX_HTML_PREVIEW_BYTES / 2 + 1)]) {
      writeFileSync(page, bytes)
      expect(() => readHtmlArtifact(page, workspace)).toThrow()
    }
    writeFileSync(join(workspace, 'secret.txt'), 'text')
    expect(() => readHtmlArtifact(join(workspace, 'secret.txt'), workspace)).toThrow(/HTML file/)
  })
})
