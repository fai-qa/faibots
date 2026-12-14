// Drive the actual project UI and main-process file picker options. Only the
// Windows user's selection is supplied by the fixture.
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

exports.testProjectSources = async ({ profile, projectId, mode, invoke, js, click, wait }) => {
  const { dialog } = require('electron')
  const list = () => invoke('projects:list-sources', { projectId })
  const library = async () => (await invoke('content:project', { projectId })).library
  const initial = await library()
  assert.deepEqual(initial.map(row => [row.source.name, row.selected]), [['notes-0.md', false], ['notes-1.md', true]])
  const selected = await list()
  assert.deepEqual(selected.map(item => item.name), ['notes-1.md'])
  const field = 'section[aria-label="Library"]'
  const visible = () => js(`document.querySelector('${field}')?.innerText || ''`)
  const saved = dialog.showOpenDialog
  let picked, pathList = []
  const pick = async (paths, revision = false) => {
    picked = undefined
    pathList = paths
    if (revision) await click('Add revision', field + ' li details[open] button')
    else await click('Attach notes', field + ' button')
    await wait(() => picked && js(`[...document.querySelectorAll('${field} button')].some(b=>b.textContent==='Attach notes'&&!b.disabled)`), 'file selection returned')
    assert.deepEqual(picked.filters[0].extensions, ['md', 'txt', 'pdf'])
    assert.deepEqual(picked.properties, revision ? ['openFile'] : ['openFile', 'multiSelections'])
  }
  dialog.showOpenDialog = async (...args) => {
    picked = args.at(-1)
    return { canceled: !pathList.length, filePaths: pathList }
  }
  const file = (name, text) => {
    const path = join(profile, name)
    writeFileSync(path, text)
    return path
  }
  try {
    await wait(async () => (await visible()).includes('notes-1.md'), 'initial selection')
    if (mode === 'create') {
      await pick([file('unconfirmed.md', 'PRIVATE_BATCH_MARKER'), file('too-large.txt', Buffer.alloc(10 * 1024 * 1024 + 1))])
      await wait(async () => (await visible()).includes('No notes from this selection were added.'), 'batch failure guidance')
      assert.match(await visible(), /too-large.txt.*10 MB/)
      assert.doesNotMatch(await visible(), /unconfirmed/)
      assert.deepEqual(await library(), initial)
      assert.deepEqual(await list(), selected)
      await pick([])
      assert.deepEqual(await library(), initial)
      return
    }
    // A new run uses the current selection, unlike a trial replaying pinned sources.
    const fresh = await invoke('projects:start-mission', { projectId })
    const done = await wait(async () => {
      const run = (await invoke('projects:list-runs', { projectId })).find(r => r.id === fresh.id)
      return run && ['complete', 'failed', 'partial'].includes(run.status) && run
    }, 'fresh review using only the prior selection')
    assert.equal(done.status, 'complete')
    const result = (await invoke('artifacts:list', { projectId })).find(row => row.artifact.id === done.artifactId)
    assert.match(result.content, /A separate team plans a design review/)
    assert.doesNotMatch(result.content, /PRIVATE_BATCH_MARKER|unconfirmed|first team plans/)
    const note = file('reviewed.md', 'Reviewed notes only')
    const pdf = join(profile, 'report.PDF')
    await pick([note, pdf])
    await wait(async () => (await visible()).includes('report.PDF'), 'new PDF in Library')
    const after = await library()
    assert.deepEqual(after.slice(0, 2), initial)
    assert.deepEqual((await list()).map(item => item.name), ['notes-1.md', 'reviewed.md', 'report.PDF'])
    const [first, report] = after.slice(2)
    const read = sourceId => invoke('content:read-source', { projectId, sourceId })
    assert.match((await read(report.source.id)).text, /Expected shipment 23/)
    assert.equal((await read(first.source.id)).text, 'Reviewed notes only')
    await js(`(() => {
      const rows = [...document.querySelectorAll('${field} li')]
      rows.find(row => row.innerText.includes('reviewed.md')).querySelector('summary').click()
    })()`)
    // Hidden details for other items must never receive this revision.
    await pick([file('revision.txt', 'Latest approved note')], true)
    await wait(async () => (await visible()).includes('revision.txt'), 'updated Library revision')
    const updated = await library()
    assert.deepEqual(updated.slice(0, 2), initial)
    assert.equal(updated[2].itemId, first.itemId)
    assert.equal(updated[2].revision, 2)
    assert.equal((await read(updated[2].source.id)).text, 'Latest approved note')
    assert.equal((await read(first.source.id)).text, 'Reviewed notes only')
    assert.deepEqual((await list()).map(item => item.name), ['notes-1.md', 'revision.txt', 'report.PDF'])
  } finally { dialog.showOpenDialog = saved }
}
