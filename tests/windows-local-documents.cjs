// Real Office files and printed PDF from the same safe, offline review.
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { readFileSync } = require('node:fs')
const { unzipSync, strFromU8 } = require('fflate')
const { verifyFiles } = require('./fixtures/office-export.cjs')
const journey = require('./fixtures/windows-journey.cjs')

journey(__filename, {
  stages: ['files'],
  appRoot: process.env.FAIBOTS_SMOKE_ASAR,
  models: [],
  verify(calls) { assert.equal(calls.length, 0) },
  async run({ profile, window, evaluate, type, key, button, wait, invoke }) {
    const view = window.webContents
    const dialog = '[role="dialog"]'
    const box = 'main textarea[aria-label="Message fai"]'
    const text = dialog + ' textarea'
    const field = 'input[aria-label="Search marketplace"]'
    const review = '[aria-label="File contents"]'
    const value = sel => evaluate(s => document.querySelector(s)?.value, sel)
    const focused = sel => wait('focus ' + sel, () => evaluate(s => document.activeElement?.matches(s), sel))
    const closed = () => wait('closed', () => evaluate(() => !document.querySelector('[role="dialog"]')))
    const click = label => button(label, dialog)
    const pick = label => button(label, 'main [role="listbox"]')
    const draft = 'Only for the chat. '
    const lead = (await invoke('bots:list')).find(bot => bot.isPrimary)
    const dm = await invoke('conv:open-dm', { botId: lead.id })
    const downloads = []
    view.session.on('will-download', (_, item) => {
      downloads.push(item.getFilename())
      item.setSavePath(join(profile, 'output-' + downloads.length))
    })

    await type(draft + '/file', box)
    await pick('Create a file')
    await pick('New Excel workbook')
    await focused(text)
    assert.equal(await value(text), '')
    assert(await evaluate(() => [...document.querySelectorAll('[role=dialog] button')].some(b => b.textContent === 'Review contents' && b.disabled)))
    await type('Name,Password\nPerson,hidden', text)
    await click('Review contents')
    await wait('blocked table', () => evaluate(() => document.querySelector('[role=alert]')?.innerText.includes('Remove sensitive fields')))
    await evaluate(sel => document.querySelector(sel).select(), text)
    const data = 'City\tCode\tUnits\tMemo\nDoha\t001\t196\t=1+1'
    await type(data, text)
    await click('Review contents')
    await focused(review)
    assert.deepEqual(await evaluate(() => Array.from(document.querySelectorAll('table td'), el => el.textContent)), ['Doha', '001', '196', '=1+1'])
    await evaluate(() => document.querySelector('[role=dialog] [aria-label="Export on this computer"] button').focus())
    key('Escape')
    await wait('safe discard decision', () => evaluate(() => document.activeElement.textContent === 'Keep editing'))
    key('Escape')
    await focused(review)
    assert.deepEqual(downloads, [])
    const root = { view, click, dir: profile, evaluate: js => view.executeJavaScript(js) }
    await verifyFiles(root, 'units', ['Doha', '196'], /Only for the chat|Person|hidden/)
    const workbook = unzipSync(readFileSync(join(profile, 'units.xlsx')))
    const cells = strFromU8(workbook['xl/worksheets/sheet2.xml'])
    assert.match(cells, />001</)
    assert.match(cells, /<v>196<\/v>/)
    assert.match(cells, />=1\+1</)
    await click('Edit draft')
    await focused(text)
    assert.equal(await value(text), data)
    key('Escape')
    await button('Discard draft')
    await closed()
    assert.equal(await value(box), draft)

    key('K', ['control'])
    await type('New Word document', 'input[aria-label="Jump to"]')
    await wait('local file shortcut', () => evaluate(() =>
      document.querySelector('[role="option"][aria-selected="true"]')?.getAttribute('aria-label') === 'New Word document'))
    key('Enter')
    await focused(text)
    assert.equal(await value(text), '')
    key('Escape')
    await closed()
    assert.equal(await value(box), draft)

    await type('/marketplace', box)
    await pick('Marketplace')
    await type('عرض تقديمي', field)
    const source = '[data-resource="file:pptx"]'
    await wait('slide editor', () => evaluate(sel => {
      const action = document.querySelector(sel)
      if (!action || action.closest('li').querySelector('[lang=ar]')?.dir !== 'rtl') return false
      action.focus()
      return true
    }, source))
    await focused(source)
    key('Space')
    await focused(text)
    assert.equal(await value(text), '')
    await click('Use example')
    assert.match(await value(text), /## /)
    await evaluate(sel => document.querySelector(sel).select(), text)
    const notes = '# Results\n\n## Sales\n\n|City|Units|\n|---|---|\n|Doha|196|\n\n## Actions\n\nReview shipments.\n\npassword =\nprivate-marker | keep out'
    await type(notes, text)
    await click('Review contents')
    await focused(review)
    assert.doesNotMatch(await evaluate(s => document.querySelector(s).innerText, review), /private-marker|Only for the chat/)
    assert.equal(downloads.length, 4)
    await verifyFiles(root, 'slides', ['Doha', '196', 'Review shipments'], /private-marker|Only for the chat/)
    const deck = unzipSync(readFileSync(join(profile, 'slides.pptx')))
    assert.match(strFromU8(deck['ppt/slides/slide1.xml']), /<a:t>Sales<\/a:t>/)
    assert.match(strFromU8(deck['ppt/slides/slide2.xml']), /<a:t>Actions<\/a:t>/)
    await click('Close')
    await button('Discard draft')
    await closed()
    await focused(source)
    assert.equal(await value(field), 'عرض تقديمي')
    await evaluate(sel => document.querySelector(sel).select(), field)
    await type('لوحة التحكم', field)
    await button('Open Dashboard')
    await wait('dashboard', () => evaluate(() => [...document.querySelectorAll('main button')].some(b => b.textContent === 'Import CSV')))
    await button('Import CSV')
    await wait('CSV import', () => evaluate(() => !!document.querySelector('[role=dialog] input[type=file]')))
    key('Escape')
    await closed()
    assert.equal(downloads.length, 8)
    assert.equal((await invoke('conv:entries', { conversationId: dm.id })).entries.length, 0)
    console.log('Verified offline drafts, cancellation, eight files and Dashboard without a provider.')
  }
})
