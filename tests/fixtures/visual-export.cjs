// Real downloads from the sandboxed Dashboard, saved only inside the disposable smoke profile.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { unzipSync } = require('fflate')
const { until } = require('./windows-renderer.cjs')

// Run in the renderer so the reference and download use identical fonts and antialiasing.
// Force the negative control through a small canvas first: scaling an SVG directly may
// preserve vectors in some Chromium versions, whereas scaling a bitmap cannot.
async function comparePixels(svg, png) {
  const load = async url => {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  }
  const surface = (width, height) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    return canvas.getContext('2d')
  }
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  root.setAttribute('width', '3200')
  root.setAttribute('height', '1800')
  const full = await load('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root)))
  const preview = surface(1600, 900)
  preview.drawImage(document.querySelector('[role=dialog] img'), 0, 0)
  const output = surface(3200, 1800)
  const read = image => {
    output.drawImage(image, 0, 0, 3200, 1800)
    // Title glyphs and the final, unoccluded part of the chart's 3-unit baseline.
    const line = root.querySelector('line[stroke-width="3"]')
    return {
      text: output.getImageData(112, 104, 1720, 192).data,
      line: output.getImageData(Number(line.getAttribute('x2')) * 2 - 24, Number(line.getAttribute('y2')) * 2 - 6, 20, 12).data
    }
  }
  const reference = read(full)
  const stretched = read(preview.canvas)
  const actual = read(await load('data:image/png;base64,' + png))
  function difference(a, b) {
    let error = 0
    for (let i = 0; i < a.length; i++) error += Math.abs(a[i] - b[i])
    return error
  }
  return ['text', 'line'].map(region => ({
    region, exported: difference(reference[region], actual[region]), stretched: difference(reference[region], stretched[region])
  }))
}

async function verifyVisualExport({ view, profile, chartTitle, click, fill, evaluate, invoke, screenshot }) {
  const { BrowserWindow, nativeImage } = require('electron')
  async function download(button, file, title = file.startsWith('chart-') ? chartTitle : 'Delivery plan') {
    let state, suggested
    const target = join(profile, file)
    view.session.once('will-download', (_event, item) => {
      suggested = item.getFilename()
      item.setSavePath(target)
      item.once('done', (_event, result) => { state = result })
    })
    await click('Export ' + button)
    await until(() => state, button + ' visual download')
    assert.equal(state, 'completed')
    assert.equal(suggested, title + '.' + file.split('.').at(-1))
    return readFileSync(target)
  }
  const ready = () => until(() => evaluate(`(() => {
    const dialog = document.querySelector('[role=dialog]')
    return dialog?.querySelector('img')?.naturalWidth === 1600 &&
      [dialog, dialog.parentElement].every(el => Number(getComputedStyle(el).opacity) >= .99)
  })()`), 'fully visible visual preview')
  const close = async () => {
    await evaluate('document.querySelector(\'[role=dialog] button[aria-label="Close"]\').click()')
    await until(() => evaluate("!document.querySelector('[role=dialog]')"), 'closed visual dialog')
  }
  const before = await invoke('dashboard:list')
  await click('Export chart ' + chartTitle)
  await ready()
  await screenshot('visual-chart', 'Export preview')
  const svg = (await download('SVG', 'chart-export.svg')).toString('utf8')
  assert(svg.includes(chartTitle) && svg.includes('Planned 60') && svg.includes('Delivered 58'))
  assert(!/<script|<foreignObject|<image|<[^>]*\bhref=/i.test(svg))
  assert(!/<[^>]*(?:NaN|Infinity)/.test(svg), 'SVG geometry must stay finite')
  const png = await download('PNG', 'chart-export.png')
  const bitmap = nativeImage.createFromBuffer(png)
  assert.deepEqual(bitmap.getSize(), { width: 3200, height: 1800 })
  assert(bitmap.toBitmap().includes(Buffer.from([179, 101, 23, 255])), 'Blue plot must appear in the rendered pixels')
  const pixels = await evaluate(`(${comparePixels})(${JSON.stringify(svg)}, ${JSON.stringify(png.toString('base64'))})`)
  console.log('Visual PNG pixel differences from a full-resolution SVG render', pixels)
  for (const { region, exported, stretched } of pixels) {
    assert(stretched > 1000, region + ' pixels must distinguish an enlarged preview')
    assert(exported < stretched / 20, region + ' must match native resolution, got ' + exported + ' vs ' + stretched)
  }
  const word = unzipSync(await download('Word', 'chart-export.docx'))
  assert(Object.entries(word).some(([name, bytes]) => name.startsWith('word/media/') && png.equals(bytes)), 'Word embeds the exported PNG')
  assert(Buffer.from(word['word/document.xml']).toString().includes('Delivered 58'))
  await close()

  await click('Charts & diagrams')
  await click('Paste table')
  await fill('Paste a table', 'Market,Orders\nNorth,invalid')
  await click('Replace chart data')
  await until(() => evaluate('document.querySelector(\'button[aria-label="Export PNG"]\')?.disabled'), 'malformed rows cannot export')
  await fill('Paste a table', 'Market,Orders\nNorth,31\nSouth,50')
  await click('Replace chart data')
  await until(() => evaluate("document.querySelector('[role=dialog] img')?.alt.includes('Orders 31')"), 'pasted chart data')
  await click('Process')
  await fill('Visual title', 'Delivery plan')
  await fill('Step 1 name', 'Prepare & check')
  await fill('Step 1 detail', 'Review the order')
  await fill('Step 2 name', 'Dispatch')
  await fill('Step 2 detail', 'Confirm the pickup time')
  await fill('Step 3 name', 'Deliver')
  await fill('Step 3 detail', 'Record acceptance')
  await ready()
  await screenshot('visual-diagram', 'Export preview')
  const deck = unzipSync(await download('PowerPoint', 'diagram-export.pptx'))
  const media = Object.entries(deck).find(([name]) => name.startsWith('ppt/media/') && name.endsWith('.png'))
  assert(media && !png.equals(media[1]), 'PowerPoint includes the edited diagram')
  assert.deepEqual(nativeImage.createFromBuffer(Buffer.from(media[1])).getSize(), bitmap.getSize())
  const slide = Buffer.from(deck['ppt/slides/slide1.xml']).toString()
  assert(slide.includes('Prepare &amp; check') && slide.includes('Record acceptance'))
  // The initial Arabic word belongs on the right. Compare the actual saved SVG
  // geometry to the independently positioned Latin phrase inside the same title.
  const mixedTitle = 'نتائج Doha Q4 — 98%، الملخص'
  await fill('Visual title', mixedTitle)
  await ready()
  const bilingual = (await download('SVG', 'mixed.svg', mixedTitle)).toString('utf8')
  assert(!/<script|<foreignObject|<image|<[^>]*\bhref=/i.test(bilingual))
  const bounds = await evaluate(`(() => {
    const root = new DOMParser().parseFromString(${JSON.stringify(bilingual)}, 'image/svg+xml').documentElement
    const text = root.querySelector('text')
    root.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none'
    document.body.appendChild(root)
    try {
      const box = text.getBBox()
      const x = index => text.getStartPositionOfChar(index).x
      return { text: text.textContent, left: box.x, right: box.x + box.width,
        start: x(0), latin: x(text.textContent.indexOf('D')), end: x(text.textContent.length - 1) }
    } finally { root.remove() }
  })()`)
  assert.equal(bounds.text, mixedTitle)
  assert(bounds.start > bounds.latin && bounds.latin > bounds.end, 'Arabic reading order across the Latin phrase')
  assert(bounds.left >= 60 && bounds.right <= 1540, 'RTL title stays inside the chart')
  const arabicPng = await download('PNG', 'mixed.png', mixedTitle)
  const arabicDeck = unzipSync(await download('PowerPoint', 'mixed.pptx', mixedTitle))
  assert(Object.entries(arabicDeck).some(([name, bytes]) => name.startsWith('ppt/media/') && arabicPng.equals(bytes)))
  await fill('Visual title', 'Delivery plan')
  await click('Timeline')
  await ready()
  await click('Enlarge')
  await until(() => evaluate(`(() => {
    const dialog = document.querySelector('[role=dialog]')
    const image = dialog.querySelector('img').getBoundingClientRect()
    return image.bottom <= dialog.querySelector('footer').getBoundingClientRect().top && image.right <= innerWidth
  })()`), 'enlarged timeline fits above the export controls')
  await screenshot('visual-timeline', 'Back to editor')
  await click('Back to editor')
  const win = BrowserWindow.fromWebContents(view)
  const initialSize = win.getSize()
  try {
    win.setSize(900, 600)
    await until(() => evaluate(`(() => {
      const dialog = document.querySelector('[role=dialog]')
      const buttons = [...dialog.querySelectorAll('footer button')]
      return innerWidth <= 900 && dialog.scrollWidth <= dialog.clientWidth &&
        buttons.length === 4 && buttons.every(button => {
          const rect = button.getBoundingClientRect()
          return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
        })
    })()`), 'visual editor and export actions fit the minimum window')
    await screenshot('visual-narrow', 'Milestones')
  } finally { win.setSize(...initialSize) }
  await close()
  assert.deepEqual(await invoke('dashboard:list'), before, 'Exporting leaves the saved dashboard untouched')
}

module.exports = { verifyVisualExport }
