const assert = require('node:assert/strict')
const prompt = 'Write a short Northstar calendar dispatch note for the operator.'
const note = 'Northstar dispatch note: the delivery review is complete. The operator should confirm the final handoff.'
function calendarReply(messages) {
  const last = messages.findLast(m=>m.role==='user')
  if (JSON.stringify(last?.content).includes(prompt)) return note
}

async function verifyCalendar({bot,click,fill,evaluate,invoke,screenshot,contains,until,select}) {
  const name='Northstar delivery review'
  const today=new Date()
  const future=new Date(today.getFullYear(),today.getMonth(),today.getDate()+1)
  const key=[future.getFullYear(),String(future.getMonth()+1).padStart(2,'0'),String(future.getDate()).padStart(2,'0')].join('-')
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  const previousKey = [yesterday.getFullYear(), String(yesterday.getMonth() + 1).padStart(2, '0'), String(yesterday.getDate()).padStart(2, '0')].join('-')
  if (today.getDay() === 1) await click('Previous week')
  assert.equal(await evaluate(`document.querySelector('[aria-label="New routine on ${previousKey}"]').disabled`), true)
  await click('Today')
  if (future.getDay()===1) await click('Next week')
  await click('New routine on '+key)
  assert.equal(await evaluate('document.querySelector(\'input[aria-label="Routine date"]\').value'),key)
  await fill('Name',name);await fill('Task',prompt)
  await click('Create routine')
  let routine=await until(async()=>(await invoke('routines:list',{botId:bot.id})).find(r=>r.name===name),'one-time plan')
  assert.equal(routine.schedule.kind,'once')
  assert.equal(new Date(routine.schedule.at).getDate(),future.getDate())
  assert.equal(new Date(routine.schedule.at).getHours(),9)
  await contains(name);await until(()=>evaluate('document.querySelector(\'[aria-label="Routine calendar"]\').innerText.includes("Northstar delivery review")'),'named week card')
  await screenshot('calendar-week',name)
  await click('Month')
  await until(()=>evaluate('document.querySelector(\'[aria-label="Routine calendar"]\').innerText.includes("Northstar delivery review")'),'named month card')
  await screenshot('calendar-month',name)
  await click('Day');await select('Routine owner',bot.id);await click('Today')
  // Replan through the normal scheduling service so the same persisted definition fires during this test.
  await invoke('routines:save',{...routine,schedule:{kind:'once',at:Date.now()+1600}})
  const receipt=await until(async()=>(await invoke('routines:runs',{routineId:routine.id})).find(r=>r.status==='done'),'scheduled chat note',28000)
  assert.equal(receipt.trigger,'schedule')
  const saved=await invoke('conv:entries',{conversationId:receipt.conversationId})
  assert(saved.entries.some(e=>e.id===receipt.entryId && e.trigger?.routineId===routine.id && e.text===prompt))
  assert(saved.entries.some(e=>e.author.kind==='bot' && e.author.botId===bot.id && e.meta?.turnId===receipt.turnId && e.text===note))
  routine=(await invoke('routines:list',{botId:bot.id})).find(r=>r.id===routine.id)
  assert.equal(routine.nextRunAt,undefined)
  assert.equal((await invoke('routines:runs',{routineId:routine.id})).length,1)
  // The scheduled run may have crossed midnight since opening the day view.
  await click('Today')
  if (new Date(receipt.startedAt).toDateString() !== new Date().toDateString()) await click('Previous day')
  await until(()=>evaluate('document.querySelector(\'[aria-label="Routine calendar"]\').innerText.includes("done")'),'recorded day card')
  await screenshot('calendar-history',name)
}
module.exports = {calendarReply,verifyCalendar}
