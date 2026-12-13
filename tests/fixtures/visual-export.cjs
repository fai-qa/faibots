// Real downloads from the sandboxed Dashboard, saved only inside the disposable smoke profile.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { unzipSync } = require('fflate')
const { until } = require('./windows-renderer.cjs')

async function verifyVisualExport({ view, profile, chartTitle, click, fill, evaluate, invoke, screenshot }) {
  const { BrowserWindow, nativeImage } = require('electron')
  async function download(button, file) {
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
    assert.equal(suggested, (file.startsWith('chart-') ? chartTitle : 'Delivery plan') + '.' + file.split('.').at(-1))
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
