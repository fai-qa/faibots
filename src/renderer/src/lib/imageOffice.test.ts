import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { createImageOffice, fitImage, officeText } from './imageOffice'

const image = {
  title: 'Plan <Q1> & "Q2"',
  caption: 'مرحبا · Q1 & Q2',
  png: Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), c => c.charCodeAt(0)),
  width: 1, height: 1
}

describe('offline figure export', () => {
  it.each(['docx', 'pptx'] as const)('reopens %s with the original PNG and a legible caption', async format => {
    const files = unzipSync(await createImageOffice(format, image))
    const page = format === 'docx' ? 'word/document.xml' : 'ppt/slides/slide1.xml'
    const png = Object.keys(files).find(name => name.endsWith('.png'))!
    expect(files[png]).toEqual(image.png)
    expect(strFromU8(files[page]!)).toContain('مرحبا · Q1 &amp; Q2')
    expect(strFromU8(files[page]!)).toContain('Plan &lt;Q1&gt; &amp;')
    expect(strFromU8(files['docProps/core.xml']!)).toContain('Plan &lt;Q1&gt; &amp;')
    for (const [name, part] of Object.entries(files)) {
      if (name.endsWith('.rels')) expect(strFromU8(part)).not.toMatch(/TargetMode="External"/)
    }
  })

  it('preserves aspect ratio and rejects inconsistent dimensions', async () => {
    expect(fitImage({ ...image, width: 1920, height: 1080 }, 1200, 800)).toEqual({ width: 1200, height: 675 })
    expect(officeText('Test\0\ud800\u0001 🌐')).toBe('Test��� 🌐')
    await expect(createImageOffice('docx', { ...image, width: 2 })).rejects.toThrow(/PNG/)
  })
})
