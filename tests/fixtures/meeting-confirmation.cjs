const assert = require('node:assert/strict')

// Change only the endpoint path while the confirm dialog is open. No audio may leave on that approval.
module.exports = async function checkMeetingConfirmation({ provider, meeting, evaluate, invoke, wait, click }) {
  const select = 'document.querySelector(\'aside select[aria-label="Transcription provider"]\')'
  const dialog = 'document.querySelector(\'[role="dialog"]\')'
  const send = '[...document.querySelectorAll("aside button")].find(b => b.textContent === "Transcribe")'
  const twin = await invoke('providers:save', { kind: provider.kind, label: provider.label, enabled: true,
    defaultModelId: provider.defaultModelId, baseUrl: provider.baseUrl + '/private-path' })
  const current = async () => (await invoke('meetings:list', { botId: meeting.botId })).find(m => m.id === meeting.id)
  await wait(() => evaluate(`[...(${select}?.options || [])].some(o => o.textContent.includes("${twin.id.slice(-8)}"))`), 'provider loading')
  await evaluate(`(() => {
    const el = ${select}
    el.value = "${provider.id}"
    el.dispatchEvent(new Event('change', {bubbles:true}))
    const field = document.querySelector('aside input[aria-label="Transcription model"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'fixture-speech')
    field.dispatchEvent(new Event('input', {bubbles:true}))
  })()`)
  const request = async () => {
    await wait(() => evaluate(`Boolean(${send} && !${send}.disabled)`), 'ready to transcribe')
    await click('aside button', 'Transcribe')
    await wait(() => evaluate(`Boolean(${dialog}?.innerText.includes('Send recording'))`), 'review recording')
    const text = await evaluate(`${dialog}.innerText`)
    assert(text.includes(new URL(provider.baseUrl).origin) && text.includes('fixture-speech') && text.includes(meeting.title))
    assert(!text.includes('/v1'))
  }
  await request()
  const addressed = await evaluate(`${dialog}.innerText`)
  assert(addressed.includes(provider.id.slice(-8)) && !addressed.includes(twin.id.slice(-8)))
  await invoke('providers:save', { ...provider, baseUrl: provider.baseUrl + '/other' })
  await click('[role=dialog] button', 'Transcribe')
  await wait(() => evaluate(`document.body.innerText.includes('provider changed')`), 'changed provider refused')
  assert.deepEqual(await current(), meeting)
  await invoke('providers:save', { ...provider, label: 'Verified audio' })
  await wait(() => evaluate(`${select}.selectedOptions[0]?.textContent.includes('Verified audio')`), 'refreshed provider')
  await request()
  await click('[role=dialog] button', 'Transcribe')
  await wait(async () => (await current()).transcripts.length === 1, 'fresh recording approval')
  await invoke('providers:save', provider)
  console.log('Passed stale destination rejection and one reviewed transcription.')
}
