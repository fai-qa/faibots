import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const sources = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ desktopCapturer: { getSources: sources }, nativeImage: {
  createFromBuffer: (bytes: Buffer) => ({ toPNG: () => bytes, crop: (region: unknown) => ({ toPNG: () => Buffer.from(JSON.stringify(region)) }) })
} }))
import { createContextCapture } from './context-capture'

describe('selected context capture', () => {
  let directory: string
  const preview = { name: 'Fictional app', thumbnail: { isEmpty: () => false, toPNG: () => Buffer.from('synthetic pixels'), getSize: () => ({ width: 100, height: 80 }) } }
  beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'faibots-capture-test-')); sources.mockReset(); sources.mockResolvedValue([preview]) })
  afterEach(() => { vi.useRealTimers(); rmSync(directory, { recursive: true, force: true }) })
  it('saves exactly the previewed image and consumes its token', async () => {
    const service = createContextCapture(directory), [image] = await service.previews()
    const saved = service.save(image!.token)
    expect(readFileSync(saved.path).toString()).toBe('synthetic pixels')
    expect(() => service.save(image!.token)).toThrow(/expired/)
  })
  it('validates crop bounds before persisting and expires previews', async () => {
    const service = createContextCapture(directory), [image] = await service.previews()
    expect(() => service.save(image!.token, { x: 90, y: 0, width: 20, height: 20 })).toThrow(/inside/)
    const saved = service.save(image!.token, { x: 4, y: 5, width: 20, height: 30 })
    expect(JSON.parse(readFileSync(saved.path, 'utf8'))).toEqual({ x: 4, y: 5, width: 20, height: 30 })
    const [later] = await service.previews()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_001)
    expect(() => service.save(later!.token)).toThrow(/expired/)
    vi.restoreAllMocks()
  })
  it('does not repopulate discarded previews when native capture completes late', async () => {
    let finish!: (result: unknown[]) => void
    sources.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const service = createContextCapture(directory), pending = service.previews()
    service.discard(); finish([preview])
    expect(await pending).toEqual([])
  })
})
