import { startsRtl, wordRunDirection } from './export-direction'

/** Single-figure exports. The supplied PNG already contains its visible title. */
export interface OfficeImage {
  title: string
  description?: string
  png: Uint8Array
  width: number
  height: number
  caption?: string
}

export function officeText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff\ud800-\udfff]/gu, '�')
}

export function fitImage(image: OfficeImage, width: number, height: number) {
  const scale = Math.min(width / image.width, height / image.height)
  return { width: image.width * scale, height: image.height * scale }
}

export function pngData(png: Uint8Array) {
  let binary = ''
  for (let i = 0; i < png.byteLength; i += 0x4000) {
    binary += String.fromCharCode(...png.subarray(i, i + 0x4000))
  }
  return 'data:image/png;base64,' + btoa(binary)
}

export async function createImageOffice(format: 'docx' | 'pptx', image: OfficeImage): Promise<Uint8Array> {
  const { width, height, png } = image
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  if (png.length < 33 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      !width || !height || view.getUint32(16) !== width || view.getUint32(20) !== height) {
    throw new Error('The figure size does not match its PNG. Export the figure again.')
  }
  const title = officeText(image.title)
  const description = officeText(image.description || title)
  const caption = officeText(image.caption?.trim() ?? '')
  if (format === 'docx') {
    const { AlignmentType, Document, ImageRun, Packer, PageOrientation, Paragraph, TextRun } = await import('docx')
    const size = fitImage(image, 1016, caption ? 600 : 680)
    const doc = new Document({
      creator: 'faibots', title,
      sections: [{
        properties: { page: {
          size: { orientation: PageOrientation.LANDSCAPE },
          margin: { top: 720, bottom: 720, left: 720, right: 720 }
        } },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, children: [
            new ImageRun({ type: 'png', data: png, transformation: size,
              altText: { name: 'Figure', title, description } })
          ] }),
          ...(caption ? [new Paragraph({ alignment: AlignmentType.CENTER, bidirectional: startsRtl(caption), spacing: { before: 200 },
            children: [new TextRun({ text: caption, rightToLeft: wordRunDirection(caption), color: '405963', size: 22 })] })] : [])
        ]
      }]
    })
    return new Uint8Array(await Packer.toArrayBuffer(doc))
  }

  const { default: PowerPoint } = await import('pptxgenjs')
  const deck = new PowerPoint()
  deck.layout = 'LAYOUT_WIDE'
  deck.author = 'faibots'
  deck.title = title
  const slide = deck.addSlide()
  const frame = caption ? 6.78 : 7.5
  const size = fitImage(image, 40 / 3, frame)
  slide.addImage({ data: pngData(png), altText: description,
    x: (40 / 3 - size.width) / 2, y: (frame - size.height) / 2, w: size.width, h: size.height })
  if (caption) slide.addText(caption, {
    x: 0.35, y: frame, w: 12.63, h: 0.64, align: 'center', rtlMode: startsRtl(caption), margin: 0, fit: 'shrink', fontSize: 14, color: '405963'
  })
  return new Uint8Array(await deck.write({ outputType: 'arraybuffer', compression: true }) as ArrayBuffer)
}
