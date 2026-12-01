import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const sources = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ desktopCapturer: { getSources: sources }, nativeImage: {
  createFromBuffer: () => ({ toPNG: () => Buffer.from('reencoded image'), crop: (region: unknown) => ({ toPNG: () => Buffer.from(JSON.stringify(region)) }) })
} }))
import { createContextCapture } from './context-capture'

describe('selected context capture', () => {
  let directory: string
  const preview = { id: 'window:1', name: 'Fictional app', thumbnail: { isEmpty: () => false, toPNG: () => Buffer.from('synthetic pixels'), getSize: () => ({ width: 100, height: 80 }) } }
  beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'faibots-capture-test-')); sources.mockReset(); sources.mockResolvedValue([preview]) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); rmSync(directory, { recursive: true, force: true }) })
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

  it('captures the selected source at larger bounded size and saves only the reviewed pixels', async () => {
    const service = createContextCapture(directory), [listed] = await service.previews()
    const high = { ...preview, thumbnail: { ...preview.thumbnail, toPNG: () => Buffer.from('reviewed large image'), getSize: () => ({ width: 2400, height: 1500 }) } }
    sources.mockResolvedValue([high])
    const selected = await service.select(listed!.token)
    expect(sources).toHaveBeenLastCalledWith({ types: ['window'], thumbnailSize: { width: 2560, height: 1600 }, fetchWindowIcons: false })
    expect(selected).toMatchObject({ width: 2400, height: 1500, image: `data:image/png;base64,${Buffer.from('reviewed large image').toString('base64')}` })
    expect(selected.token).not.toBe(listed!.token)
    sources.mockRejectedValue(new Error('The source changed after review'))
    expect(readFileSync(service.save(selected.token).path, 'utf8')).toBe('reviewed large image')
    expect(sources).toHaveBeenCalledTimes(2)
  })

  it('refreshes an expired selected image and invalidates the prior selected token', async () => {
    vi.useFakeTimers(); vi.setSystemTime(10_000)
    const service = createContextCapture(directory), [listed] = await service.previews()
    const first = await service.select(listed!.token)
    vi.advanceTimersByTime(120_000)
    expect(() => service.save(first.token)).toThrow(/Refresh/)
    const refreshed = await service.select(first.token)
    expect(refreshed.expiresAt).toBe(250_000)
    expect(() => service.save(first.token)).toThrow(/expired/)
    expect(readFileSync(service.save(refreshed.token).path, 'utf8')).toBe('synthetic pixels')
  })

  it('does not retain a selected capture that finishes after discard or refresh', async () => {
    const service = createContextCapture(directory), [listed] = await service.previews()
    let finish!: (result: unknown[]) => void
    sources.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = service.select(listed!.token)
    const rejected = expect(pending).rejects.toThrow(/changed/)
    service.discard(); finish([preview]); await rejected
    expect(() => service.save(listed!.token)).toThrow(/expired/)
    const [next] = await service.previews()
    sources.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const late = service.select(next!.token), lateRejected = expect(late).rejects.toThrow(/changed/)
    await service.previews(); finish([preview]); await lateRejected
  })

  it('rejects a vanished source and rejects oversized selected image bytes', async () => {
    const service = createContextCapture(directory), [listed] = await service.previews()
    sources.mockResolvedValueOnce([])
    await expect(service.select(listed!.token)).rejects.toThrow(/no longer available/)
    const huge = Buffer.alloc(12 * 1024 * 1024 + 1)
    const thumbnail = { ...preview.thumbnail, toPNG: () => huge, resize: vi.fn(() => thumbnail) }
    sources.mockResolvedValueOnce([{ ...preview, thumbnail }])
    await expect(service.select(listed!.token)).rejects.toThrow(/too large/)
    expect(thumbnail.resize).toHaveBeenCalled()
  })

  it('reduces oversized dimensions without enlarging already small sources', async () => {
    const service = createContextCapture(directory), [listed] = await service.previews()
    const resize = vi.fn(() => ({ ...preview.thumbnail, getSize: () => ({ width: 2560, height: 1440 }) }))
    sources.mockResolvedValueOnce([{ ...preview, thumbnail: { ...preview.thumbnail, getSize: () => ({ width: 7680, height: 4320 }), resize } }])
    const bounded = await service.select(listed!.token)
    expect(resize).toHaveBeenCalledWith({ width: 2560, height: 1440, quality: 'best' })
    expect(bounded.width * bounded.height).toBeLessThanOrEqual(2560 * 1600)
  })
})
