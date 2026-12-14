import { BrowserWindow, session } from 'electron'
import { checkedDocument, pageTables, type ExportBlock } from '@shared/export-document'

const escape = (text: string | number) => String(text).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]!)

function htmlBlock(block: ExportBlock, heading: string): string {
  if (block.kind === 'paragraph') {
    const text = block.runs.map(run => {
      let value = escape(run.text)
      if (run.bold) value = '<strong>' + value + '</strong>'
      if (run.italic) value = '<em>' + value + '</em>'
      return run.code ? '<code>' + value + '</code>' : value
    }).join('')
    return '<p dir="auto">' + text + '</p>'
  }
  if (block.kind === 'figure') {
    const header = Buffer.from(block.data.slice(22, 54), 'base64')
    if (header.length !== 24 || header.toString('ascii', 12, 16) !== 'IHDR' ||
      header.readUInt32BE(16) !== 2000 || header.readUInt32BE(20) !== 1000) {
      throw new Error('The chart is not a report image.')
    }
    return '<figure><img alt="' + escape(heading) + '" src="' + block.data + '">' +
      (block.caption ? '<figcaption dir="auto">' + escape(block.caption) + '</figcaption>' : '') + '</figure>'
  }
  return pageTables(block.rows).map(rows => {
    const header = rows[0]!.map(v => '<th scope="col" dir="auto">' + escape(v) + '</th>').join('')
    const body = rows.slice(1).map(row => '<tr>' + row.map(value => '<td dir="auto">' + escape(value) + '</td>').join('') + '</tr>').join('')
    return '<table><thead><tr>' + header + '</tr></thead><tbody>' + body + '</tbody></table>'
  }).join('')
}

export function printHtml(input: unknown) {
  const doc = checkedDocument(input)
  const sections = doc.sections.map(section => {
    const title = section.heading ? '<h2 dir="auto">' + escape(section.heading) + '</h2>' : ''
    return '<section>' + title + section.blocks.map(b => htmlBlock(b, section.heading)).join('') + '</section>'
  }).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escape(doc.title)}</title>
<style>
  @page{size:A4;margin:17mm}
  *{box-sizing:border-box;print-color-adjust:exact;overflow-wrap:anywhere}
  body{font:11pt/1.52 "Segoe UI",sans-serif;color:#1b2938;margin:0}
  header{border-top:4pt solid #195c62;padding:10pt 0 16pt;break-after:avoid}
  h1,h2{margin:0;line-height:1.18;letter-spacing:-.03em;break-after:avoid}
  h1{font-size:26pt}h2{font-size:16pt;color:#195c62;margin:14pt 0 9pt}
  p{white-space:pre-wrap;unicode-bidi:plaintext;margin:0 0 9pt;orphans:2;widows:2}
  code{font:9.5pt Consolas,monospace;background:#f0f4f6}
  figure{margin:0 0 10pt;break-inside:avoid}img{max-width:100%;display:block}figcaption{font-size:9pt;color:#516678}
  table{border-collapse:collapse;table-layout:fixed;width:100%;font-size:9.5pt;margin:6pt 0 13pt}
  td,th{padding:5pt 7pt;text-align:start;vertical-align:top;white-space:pre-wrap}
  th{background:#195c62;color:white}td{border-bottom:1px solid #d4e0e2}tr:nth-child(even){background:#edf4f5}
  tr{break-inside:avoid}thead{display:table-header-group}
</style></head><body><header><h1 dir="auto">${escape(doc.title)}</h1></header>${sections}</body></html>`
}

let printing = false

/** Dedicated memory-only session. No app preload, user HTML, file URLs, network access or printer. */
export async function printDocument(input: unknown): Promise<Uint8Array> {
  if (printing) throw new Error('Wait for the current PDF to finish.')
  const html = printHtml(input)
  const partition = session.fromPartition('faibots-print', { cache: false })
  const scheme = 'faibots-print'
  const url = scheme + '://local/report'
  let win: BrowserWindow | undefined
  let timeout: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Error('The PDF took longer than 30 seconds. Try again with fewer messages or cards.')
  printing = true
  try {
    partition.webRequest.onBeforeRequest((details, done) => done({ cancel: details.url !== url && !details.url.startsWith('data:image/png;') }))
    partition.protocol.handle(scheme, request => {
      if (request.url !== url) return new Response(null, { status: 404 })
      return new Response(html, { headers: {
        'Content-Type': 'text/html;charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
        'Cache-Control': 'no-store'
      } })
    })
    win = new BrowserWindow({ show: false, skipTaskbar: true, webPreferences: {
      session: partition, sandbox: true, contextIsolation: true, javascript: false, nodeIntegration: false,
      devTools: false, spellcheck: false
    } })
    const view = win.webContents
    view.setWindowOpenHandler(() => ({ action: 'deny' }))
    view.on('will-navigate', event => event.preventDefault())
    const create = async () => {
      await view.loadURL(url)
      return view.printToPDF({ printBackground: true, preferCSSPageSize: true, generateTaggedPDF: true })
    }
    return await Promise.race([create(), new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(timedOut), 30_000)
    })])
  } catch (error) {
    if (error === timedOut) throw error
    throw new Error('Could not create the PDF. Try fewer messages or cards.')
  } finally {
    clearTimeout(timeout)
    try {
      if (win && !win.isDestroyed()) win.destroy()
      partition.protocol.unhandle(scheme)
    } finally {
      printing = false
    }
  }
}
