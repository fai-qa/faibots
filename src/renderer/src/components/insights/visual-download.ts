import { createImageOffice } from '../../lib/imageOffice'
import { visualFileName, type VisualFormat } from './visual-data'
import { visualWidth, visualHeight, type Artwork } from './visual-svg'

const width = visualWidth * 2, height = visualHeight * 2
const officeType = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
}

export function imageSource(artwork: Artwork) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(artwork.svg)
}

async function rasterize(artwork: Artwork) {
  const image = new Image()
  image.src = imageSource(artwork)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not prepare the image. Try SVG instead.')
  context.drawImage(image, 0, 0, width, height)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('Could not encode the image. Try SVG instead.')), 'image/png'
  ))
}

export async function visualBlob(artwork: Artwork, format: VisualFormat) {
  if (format === 'svg') return new Blob([artwork.svg], { type: 'image/svg+xml;charset=utf-8' })
  const png = await rasterize(artwork)
  if (format === 'png') return png
  const bytes = await createImageOffice(format, {
    title: artwork.title, description: artwork.description, png: new Uint8Array(await png.arrayBuffer()), width, height
  })
  return new Blob([new Uint8Array(bytes)], { type: officeType[format] })
}

export async function downloadVisual(artwork: Artwork, format: VisualFormat) {
  const link = document.createElement('a')
  link.download = visualFileName(artwork.title, format)
  const url = URL.createObjectURL(await visualBlob(artwork, format))
  try {
    link.href = url
    link.click()
    return link.download
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}
