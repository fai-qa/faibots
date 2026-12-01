import { desktopCapturer, nativeImage } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CapturePreview, CaptureRegion } from '@shared/capture'

export function createContextCapture(dataDir: string) {
  let generation = 0
  const snapshots = new Map<string, { png: Buffer; at: number; width: number; height: number }>()
  return {
    async previews(): Promise<CapturePreview[]> {
      const request = ++generation
      snapshots.clear()
      const sources = await desktopCapturer.getSources({ types: ['window', 'screen'], thumbnailSize: { width: 1280, height: 800 } })
      if (request !== generation) return []
      const result: CapturePreview[] = []; let bytes = 0
      for (const source of sources) {
        if (source.thumbnail.isEmpty()) continue
        const png = source.thumbnail.toPNG(), size = source.thumbnail.getSize()
        if (bytes + png.length > 20 * 1024 * 1024 || result.length >= 30) break
        bytes += png.length
        const token = randomUUID()
        snapshots.set(token, { png, at: Date.now(), ...size })
        result.push({ token, name: source.name, image: `data:image/png;base64,${png.toString('base64')}`, ...size })
      }
      return result
    },
    save(token: string, region?: CaptureRegion) {
      const snapshot = snapshots.get(token)
      if (!snapshot || Date.now() - snapshot.at > 120_000) throw new Error('Capture expired. Preview the window again.')
      let image = nativeImage.createFromBuffer(snapshot.png)
      if (region) {
        const { x, y, width, height } = region
        if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || width < 1 || height < 1 || x + width > snapshot.width || y + height > snapshot.height)
          throw new Error('Choose a region inside the capture.')
        image = image.crop(region)
      }
      const directory = join(dataDir, 'captures'); mkdirSync(directory, { recursive: true })
      const path = join(directory, `${randomUUID()}.png`)
      writeFileSync(path, image.toPNG(), { flag: 'wx' })
      snapshots.clear()
      return { path }
    },
    discard() { generation++; snapshots.clear() }
  }
}
