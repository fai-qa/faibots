// Two recordings and two projects have matching names. Switch while a choice is live.
const assert = require('node:assert/strict')

module.exports = async function checkMeetingDestinations({ proof, evaluate, invoke, wait, click, botId }) {
  const { meetingId, projectId, secondId, otherId } = proof
  const picker = label => `document.querySelector('aside[aria-label=Details] select[aria-label="${label}"]')`
  const target = picker('Destination project')
  const save = `[...document.querySelectorAll('aside[aria-label=Details] button')].find(b => b.textContent === 'Save reviewed Page to project')`
  const ready = () => wait(() => evaluate(`Boolean(${target} && !${target}.disabled)`), 'reviewed recording')
  async function choose(label, id) {
    const element = picker(label)
    await wait(() => evaluate(`[...(${element}?.options || [])].some(o => o.value === "${id}")`), label)
    await evaluate(`(() => {const el = ${element}; el.value = "${id}"; el.dispatchEvent(new Event('change', {bubbles:true}))})()`)
  }
  if (!await evaluate('Boolean(document.querySelector("aside[aria-label=Details]"))'))
    await evaluate('document.querySelector(\'button[aria-label^="Toggle details"]\').click()')
  await click('[role=tab]', 'Meetings')
  await choose('Saved recordings', meetingId)
  await ready()
  const labels = await evaluate(`[...${target}.options].map(o=>o.textContent)`)
  for (const id of [projectId, otherId]) assert(labels.includes('Fictional meeting · ' + id.slice(-8)))
  await choose('Destination project', projectId)
  assert(await evaluate(`!${save}.disabled`))
  const fields = `[...document.querySelectorAll('aside[aria-label=Details] textarea')]`
  const changes = ['Tomorrow at two.', 'الاجتماع غداً']
  for (const [index, text] of changes.entries()) {
    await evaluate(`(() => {
      const el = ${fields}[${index}]
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(text)})
      el.dispatchEvent(new Event('input', { bubbles:true }))
    })()`)
  }
  await wait(() => evaluate(`!${target} && document.body.innerText.includes('Unsaved edits')`), 'unapproved edits')
  await choose('Saved recordings', secondId)
  await ready()
  assert(await evaluate(`${target}.value === '' && ${save}.disabled`))
  assert(!(await evaluate(`${fields}.map(f => f.value)`)).includes(changes[1]))
  await click('[role=tab]', 'Activity')
  await wait(() => evaluate('document.body.innerText.includes("Refresh")'), 'activity tab')
  await click('[role=tab]', 'Meetings')
  await choose('Saved recordings', meetingId)
  await wait(() => evaluate(`${fields}.length === 2`), 'restored drafts')
  assert.deepEqual(await evaluate(`${fields}.map(f => f.value)`), changes)
  await click('aside button', 'Save transcript revision')
  await click('[role=dialog] button', 'Cancel')
  assert.deepEqual(await evaluate(`${fields}.map(f => f.value)`), changes)
  await click('aside button', 'Save transcript revision')
  await click('[role=dialog] button', 'Save revision')
  await wait(() => evaluate(`document.body.innerText.includes("Transcript (revision 2)") && !${fields}[1].disabled`), 'new transcript saved')
  assert.deepEqual(await evaluate(`${fields}.map(f => f.value)`), changes)
  assert(await evaluate(`!${target}`))
  const current = async id => (await invoke('meetings:list', { botId })).find(m => m.id === id)
  assert.equal((await current(meetingId)).summary, '')
  await click('aside button', 'Accept reviewed summary')
  await ready()
  assert.equal((await current(meetingId)).summary, changes[1])
  assert(await evaluate(`${target}.value === ''`))
  await choose('Saved recordings', secondId)
  await ready()
  assert(await evaluate(`${target}.value === '' && ${save}.disabled`))

  await choose('Destination project', otherId)
  const summary = 'Omar: check the venue and confirm.'
  await invoke('meetings:review', { id: secondId, version: (await current(secondId)).updatedAt, summary, revision: 1 })
  await wait(() => evaluate(`[...document.querySelectorAll("aside textarea")].some(e=>e.value === ${JSON.stringify(summary)})`), 'replacement summary')
  await ready()
  assert(await evaluate(`${target}.value === '' && ${save}.disabled`))
  await choose('Destination project', otherId)
  const text = await evaluate('document.querySelector("aside[aria-label=Details]").innerText')
  assert(text.includes('full transcript') && text.includes('Both copies stay'))
  assert(text.includes(otherId.slice(-8)))
  await evaluate(`${save}.scrollIntoView({block:'center'})`)
  await click('button', 'Save reviewed Page to project')
  await wait(() => evaluate('document.body.innerText.includes("Open saved Page")'), 'saved Page confirmation')
  const verify = async (id, expected, absent) => {
    const content = await invoke('content:project', { projectId: id })
    assert.equal(content.pages.length, 1)
    assert.equal(content.library.length, 1)
    assert(content.library[0].selected)
    const page = await invoke('content:read-page', { projectId: id, pageId: content.pages[0].id })
    assert(page.body.includes(expected) && !page.body.includes(absent))
    return content.pages[0].id
  }
  assert.equal(await verify(projectId, 'Avery', 'Omar'), proof.pageId)
  const saved = await verify(otherId, summary, 'Avery')
  const retry = await invoke('meetings:save-project', { id: secondId, projectId: otherId,
    projectName: 'Fictional meeting', revision: 1, summary })
  assert.equal(retry.pageId, saved)
  await click('button', 'Open saved Page')
  await wait(() => evaluate(`document.querySelector('main')?.innerText.includes('Omar will confirm the venue.')`), 'open saved transcript')
  const choices = (await invoke('providers:list')).filter(p => p.label === 'Local speech fixture')
  assert.equal(choices.length, 2)
  await evaluate(`document.querySelector('button[aria-label="Settings"]').click()`)
  await click('main button', 'Models & providers')
  const rows = `document.querySelector('section[aria-label="Configured providers"]')`
  await wait(() => evaluate(`Boolean(${rows})`), 'configured providers')
  const settings = await evaluate(`${rows}.innerText`)
  for (const p of choices) assert(settings.includes(new URL(p.baseUrl).origin + ' · ' + p.id.slice(-8)))
  assert(!settings.includes('private-path'))
  console.log('Passed duplicate recording and project labels, changed review, explicit copy, exact retry and saved Page.')
}
