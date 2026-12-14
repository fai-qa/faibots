const assert = require('node:assert/strict')
const { join } = require('node:path')
const { readFileSync } = require('node:fs')
const { unzipSync, strFromU8 } = require('fflate')
const { until } = require('./windows-renderer.cjs')

async function verifyFiles({ view, click, dir, evaluate }, stem, expected, excluded, withFigure = false) {
  for (const [name, extension] of [['Word', 'docx'], ['Excel', 'xlsx'], ['PowerPoint', 'pptx'], ['PDF', 'pdf']]) {
    const file = join(dir, stem + '.' + extension)
    let state, filename
    view.session.once('will-download', (_event, item) => {
      filename = item.getFilename()
      item.setSavePath(file)
      item.once('done', (_event, result) => { state = result })
    })
    await click(name)
    await until(async () => {
      const error = await evaluate("document.querySelector('[role=dialog] [role=alert]')?.textContent")
      if (error) throw new Error(name + ' export failed: ' + error)
      return state
    }, name + ' download')
    assert.equal(state, 'completed')
    assert.equal(filename.endsWith('.' + extension), true, filename)
    const data = readFileSync(file)
    let content
    if (extension === 'pdf') {
      const { extractText } = await import('unpdf')
      const pdf = await extractText(new Uint8Array(data), { mergePages: true })
      assert(pdf.totalPages > 0)
      content = pdf.text
      assert(!data.includes('/URI ('))
      if (withFigure) assert(data.includes('/Subtype /Image'), 'The report PDF must contain the chart')
    } else {
      const files = unzipSync(data)
      const parts = Object.keys(files)
      content = parts.filter(path => /\.(xml|rels)$/.test(path)).map(path => strFromU8(files[path])).join('\n')
      assert.doesNotMatch(content, /TargetMode="External"|<f[ >]|<w:hyperlink|<a:hlinkClick/)
      if (withFigure && extension !== 'xlsx') assert(parts.some(path => path.endsWith('.png')), name + ' must embed the report chart')
      if (extension === 'xlsx') assert(parts.includes('xl/worksheets/sheet2.xml'))
    }
    for (const phrase of expected) assert(content.includes(phrase), name + ' missing reviewed text: ' + phrase)
    assert.doesNotMatch(content, excluded)
  }
}

function verifyBilingual(dir, stem) {
  const phrase = 'راجع Doha Q4 — 98%، ثم اكتب ملخصًا'
  const xml = (extension, pattern) => Object.entries(unzipSync(readFileSync(join(dir, stem + '.' + extension))))
    .filter(([name]) => pattern.test(name)).map(([, data]) => strFromU8(data)).join('\n')
  const word = xml('docx', /^word\/document\.xml$/).match(/<w:p>[\s\S]*?<\/w:p>/g).find(p => p.includes(phrase))
  assert(word && word.includes('<w:bidi/>') && !word.includes('<w:rtl'), 'mixed Word paragraph and undisturbed runs')
  const slide = xml('pptx', /^ppt\/slides\/slide\d+\.xml$/).match(/<a:p>[\s\S]*?<\/a:p>/g).find(p => p.includes(phrase))
  assert(slide && slide.includes('rtl="1"') && slide.includes('algn="r"'), 'right-to-left slide paragraph')
  assert(xml('xlsx', /^xl\/worksheets\//).includes(phrase), 'Excel keeps the same logical sequence')
}

module.exports = { verifyFiles, verifyBilingual }
