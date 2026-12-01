import { desktopCapturer, nativeImage } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CapturePreview, CaptureRegion } from '@shared/capture'

const LIFETIME = 120_000
const LIST_BYTES = 8 * 1024 * 1024
const SELECTED_BYTES = 12 * 1024 * 1024
type Snapshot = { png: Buffer; at: number; width: number; height: number; sourceId: string; name: string }

export function createContextCapture(dataDir: string) {
  let generation = 0
  let selectedToken: string | undefined
  const snapshots = new Map<string, Snapshot>()
  const describe = (token: string, snapshot: Snapshot): CapturePreview => ({ token, name: snapshot.name,
    image: `data:image/png;base64,${snapshot.png.toString('base64')}`, width: snapshot.width, height: snapshot.height, expiresAt: snapshot.at + LIFETIME })
  return {
    async previews(): Promise<CapturePreview[]> {
      const request = ++generation
      snapshots.clear(); selectedToken = undefined
      const sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 480, height: 300 }, fetchWindowIcons: false })
      if (request !== generation) return []
      const result: CapturePreview[] = []; let bytes = 0
      for (const source of sources) {
        if (source.thumbnail.isEmpty()) continue
        const png = source.thumbnail.toPNG(), size = source.thumbnail.getSize()
        if (result.length >= 30) break
        if (bytes + png.length > LIST_BYTES) continue
        bytes += png.length
        const token = randomUUID()
        const snapshot = { png, at: Date.now(), ...size, sourceId: source.id, name: source.name }
        snapshots.set(token, snapshot)
        result.push(describe(token, snapshot))
      }
      return result
    },
    async select(token: string): Promise<CapturePreview> {
      const previous = typeof token === 'string' ? snapshots.get(token) : undefined
      if (!previous) throw new Error('Capture expired. Refresh the list and choose the window again.')
      const request = ++generation
      // Electron enumerates the chosen source kind; only the selected image is retained.
      const sources = await desktopCapturer.getSources({ types: [previous.sourceId.startsWith('screen:') ? 'screen' : 'window'],
        thumbnailSize: { width: 2560, height: 1600 }, fetchWindowIcons: false })
      if (request !== generation) throw new Error('Capture changed. Choose the window again.')
      const source = sources.find(item => item.id === previous.sourceId)
      if (!source || source.thumbnail.isEmpty()) throw new Error('That window or screen is no longer available. Refresh the list.')
      let image = source.thumbnail
      const original = image.getSize()
      if (original.width < 1 || original.height < 1) throw new Error('This source has no capture image. Refresh the list.')
      const scale = Math.min(1, 2560 / original.width, 1600 / original.height)
      if (scale < 1) image = image.resize({ width: Math.max(1, Math.floor(original.width * scale)), height: Math.max(1, Math.floor(original.height * scale)), quality: 'best' })
      let png = image.toPNG()
      // Bound compressed bytes as well as dimensions, without inventing more source detail.
      if (png.length > SELECTED_BYTES) {
        const size = image.getSize()
        image = image.resize({ width: Math.max(1, Math.floor(size.width * .75)), height: Math.max(1, Math.floor(size.height * .75)), quality: 'best' })
        png = image.toPNG()
      }
      if (png.length > SELECTED_BYTES) throw new Error('This capture is too large. Choose a smaller window and refresh.')
      if (selectedToken) snapshots.delete(selectedToken)
      selectedToken = randomUUID()
      const snapshot = { png, ...image.getSize(), at: Date.now(), sourceId: source.id, name: source.name }
      snapshots.set(selectedToken, snapshot)
      return describe(selectedToken, snapshot)
    },
    save(token: string, region?: CaptureRegion) {
      const snapshot = snapshots.get(token)
      if (!snapshot || Date.now() - snapshot.at >= LIFETIME) throw new Error('Capture expired. Refresh the image before attaching it.')
      let png = snapshot.png
      if (region) {
        const { x, y, width, height } = region
        if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width < 1 || height < 1 || x + width > snapshot.width || y + height > snapshot.height)
          throw new Error('Choose a region inside the capture.')
        png = nativeImage.createFromBuffer(snapshot.png).crop(region).toPNG()
      }
      const directory = join(dataDir, 'captures'); mkdirSync(directory, { recursive: true })
      const path = join(directory, `${randomUUID()}.png`)
      writeFileSync(path, png, { flag: 'wx' })
      generation++; snapshots.clear(); selectedToken = undefined
      return { path }
    },
    discard() { generation++; snapshots.clear(); selectedToken = undefined }
  }
}
