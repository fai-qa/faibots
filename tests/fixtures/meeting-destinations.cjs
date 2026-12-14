// Two recordings and two projects have matching names. Switch while a choice is live.
const assert = require('node:assert/strict')

module.exports = async function checkMeetingDestinations({ proof, evaluate, invoke, wait, click }) {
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
  await choose('Saved recordings', secondId)
  await ready()
  assert(await evaluate(`${target}.value === '' && ${save}.disabled`))

  await choose('Destination project', otherId)
  const summary = 'Omar: check the venue and confirm.'
  await invoke('meetings:review', { id: secondId, summary, revision: 1 })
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
  console.log('Passed duplicate recording and project labels, changed review, explicit copy, exact retry and saved Page.')
}
