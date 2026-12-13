// Loopback model and UI journey for a bot-authored dashboard card in the disposable native smoke.
const assert = require('node:assert/strict')

const prompt = 'Compare these fictional weekly deliveries: planned 40, 48, 52, 60 and delivered 38, 46, 54, 58.'
const title = 'Northstar weekly deliveries'
const content = { kind: 'chart', chartType: 'bar', unit: 'deliveries', seriesName: 'Planned',
  points: [40,48,52,60].map((value, i) => ({ label: 'Week ' + (i+1), value })),
  series: [{ name: 'Delivered', values: [38,46,54,58] }] }
const reply = 'The delivery chart is on your dashboard.'

function dashboardTurn(messages) {
  const user = messages.findLastIndex(m => m.role === 'user')
  if (user < 0 || !JSON.stringify(messages[user].content).includes(prompt)) return undefined
  const results = messages.slice(user + 1).filter(m => m.role === 'tool').map(m => JSON.stringify(m.content))
  const saved = results.map(text => /Saved dashboard card ([\da-f-]{36})\./i.exec(text)).find(Boolean)
  if (!saved) return { name: 'save_dashboard_card', args: { title, content } }
  if (results.some(text => text.includes(title) && text.includes('Delivered'))) return reply
  return { name: 'list_dashboard_cards', args: { id: saved[1] } }
}

async function verifyDashboardAgent({ route, click, fill, contains, evaluate, invoke, bot, screenshot }) {
  await route('Dashboard')
  await click('Create with a bot')
  await fill('What should the card show?', prompt)
  await click('Open draft in chat')
  assert((await evaluate("document.querySelector('textarea[aria-label=\"Message fai\"]')?.value ?? ''")).includes(prompt))
  await click('Send message')
  await contains('Allow once')
  assert(!(await invoke('dashboard:list')).some(card => card.title === title), 'A pending tool approval cannot publish a chart')
  await click('Allow once')
  await contains(reply)
  await route('Dashboard')
  await contains(title)
  const cards = (await invoke('dashboard:list')).filter(card => card.title === title)
  assert.equal(cards.length, 1)
  const [card] = cards
  const chat = await invoke('conv:open-dm', { botId: bot.id })
  assert.deepEqual(card.content, content)
  const inspector = 'document.querySelector(\'[aria-label="Inspect northstar weekly deliveries values"]\')'
  await evaluate(`${inspector}.focus(); ${inspector}.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))`)
  assert.equal(await evaluate(`${inspector}.getAttribute('aria-valuenow')`), '4')
  assert((await evaluate(`${inspector}.getAttribute('aria-valuetext')`)).includes('Delivered 58 deliveries'))
  if (screenshot) await screenshot('dashboard-agent-chart', title)
  assert.equal(card.origin.botId, bot.id)
  assert.equal(card.origin.conversationId, chat.id)
  assert.ok(card.origin.turnId)
  await click('Ask for an update')
  assert((await evaluate("document.querySelector('textarea[aria-label=\"Message fai\"]')?.value ?? ''")).includes(card.id),
    'Updating must prepare a draft for the same card in its source chat')
  return card.id
}

module.exports = { dashboardTurn, verifyDashboardAgent }
