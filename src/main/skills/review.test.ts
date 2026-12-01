import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { createSkillService } from './skills'
import { createSkillReviewService } from './review'

describe('reviewed skill editing', () => {
  let dir: string, store: PlatformStore, skills: ReturnType<typeof createSkillService>, review: ReturnType<typeof createSkillReviewService>
  const draft = { name: 'review-notes', description: 'Use when reviewing selected notes.', body: 'Original instructions' }
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'faibots-skill-review-'))
    store = openStore(':memory:', { homeDir: dir })
    skills = createSkillService({ dataDir: dir, homeDir: join(dir, 'home'), store, bus: fakeBus() })
    review = createSkillReviewService({ skills })
  })
  afterEach(() => { vi.restoreAllMocks(); store.close(); rmSync(dir, { recursive: true, force: true }) })

  it('requires a review token, returns original and modified fields, then applies exactly once', () => {
    const created = skills.save(draft), snapshot = review.read(created.id)
    const preview = review.preview({ input: { ...draft, id: created.id, body: 'Modified instructions' }, expectedRevision: snapshot.revision })
    expect(preview.original?.body).toBe('Original instructions\n')
    expect(preview.modified.body).toBe('Modified instructions')
    expect(skills.get(created.id).body).toBe('Original instructions\n')
    review.apply(preview.token)
    expect(skills.get(created.id).body).toBe('Modified instructions\n')
    expect(() => review.apply(preview.token)).toThrow('expired')
  })

  it('previews creation without writing and catches a name collision before apply', () => {
    const preview = review.preview({ input: draft })
    expect(preview.original).toBeNull(); expect(skills.list()).toEqual([])
    skills.save(draft)
    expect(() => review.apply(preview.token)).toThrow('already exists')
    expect(skills.list()).toHaveLength(1)
  })

  it('rejects stale edits before preview and after preview without overwriting newer content', () => {
    const created = skills.save(draft), snapshot = review.read(created.id)
    const request = { input: { ...draft, id: created.id, body: 'My pending draft' }, expectedRevision: snapshot.revision }
    const preview = review.preview(request)
    skills.save({ ...draft, id: created.id, body: 'Saved by another editor' })
    expect(() => review.preview(request)).toThrow('changed since')
    expect(() => review.apply(preview.token)).toThrow('changed since')
    expect(skills.get(created.id).body).toBe('Saved by another editor\n')
    expect(request.input.body).toBe('My pending draft')
    const latest = review.read(created.id)
    const rebased = review.preview({ ...request, expectedRevision: latest.revision })
    expect(rebased.original?.body).toBe('Saved by another editor\n')
    expect(rebased.modified.body).toBe('My pending draft')
  })

  it('detects removal instead of recreating the deleted skill at apply', () => {
    const created = skills.save(draft), snapshot = review.read(created.id)
    const preview = review.preview({ input: { ...draft, id: created.id, body: 'Pending draft' }, expectedRevision: snapshot.revision })
    unlinkSync(join(created.dir, 'SKILL.md'))
    expect(() => review.apply(preview.token)).toThrow('removed')
    expect(skills.list()).toEqual([])
    expect(() => review.read(created.id)).toThrow('draft has been kept')
  })

  it('detects external frontmatter changes even when the visible body and mtime stay the same', () => {
    const created = skills.save(draft), snapshot = review.read(created.id), path = join(created.dir, 'SKILL.md')
    const current = readFileSync(path, 'utf8')
    writeFileSync(path, current.replace('---\n', '---\ncustom-metadata: changed\n'))
    expect(() => review.preview({ input: { ...draft, id: created.id }, expectedRevision: snapshot.revision })).toThrow('changed since')
    expect(() => review.delete(created.id, snapshot.revision)).toThrow('changed since')
    expect(readFileSync(path, 'utf8')).toContain('custom-metadata: changed')
  })

  it('rejects unreviewed updates, owner changes and invalid instructions', () => {
    const created = skills.save(draft), snapshot = review.read(created.id)
    expect(() => review.preview({ input: { ...draft, id: created.id } })).toThrow('changed since')
    expect(() => review.preview({ input: { ...draft, id: created.id, ownerBotId: 'other' }, expectedRevision: snapshot.revision })).toThrow('owner')
    expect(() => review.preview({ input: { ...draft, body: '   ' } })).toThrow()
  })

  it('keeps the skill available when deletion fails and permits a fresh reviewed retry', () => {
    const created = skills.save(draft), snapshot = review.read(created.id)
    const stub = vi.spyOn(skills, 'delete').mockImplementationOnce(() => { throw new Error('Fixture disk denied') })
    expect(() => review.delete(created.id, snapshot.revision)).toThrow('disk denied')
    expect(skills.get(created.id).body).toBe('Original instructions\n')
    stub.mockRestore()
    review.delete(created.id, snapshot.revision)
    expect(skills.list()).toEqual([])
  })
})
