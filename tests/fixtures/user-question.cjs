const assert = require('node:assert/strict')

const cases = [
  { prompt: 'Ask me to choose a delivery period for our fictional team.', question: 'Which period should the delivery report cover?',
    options: ['This week', 'This month'], answer: 'This week', text: false },
  { prompt: 'Ask me for the audience of our fictional delivery report.', question: 'Who will read the delivery report?',
    options: ['Dispatch', 'Finance'], answer: 'The night-shift supervisors', text: true }
]

function questionTurn(messages) {
  const latest = messages.findLast(m => m.role === 'user')
  const item = cases.find(c => JSON.stringify(latest?.content).includes(c.prompt))
  if (!item) return undefined
  const result = messages.findLast(m => m.role === 'tool' && m.tool_call_id === 'measure_ask_user')
  if (!result) return { name: 'ask_user', args: { question: item.question, options: item.options } }
  assert(JSON.stringify(result.content).includes(item.answer), 'The original provider invocation must receive the response')
  return 'Recorded your selection for the delivery report: ' + item.answer + '.'
}

async function verifyQuestions({ click, fill, contains, invoke, bot, screenshot, reload }) {
  const chat = await invoke('conv:open-dm', { botId: bot.id })
  for (const item of cases) {
    await fill('Message fai', item.prompt)
    await click('Send message')
    await contains(item.question)
    await contains('Dismiss question')
    const live = await invoke('conv:live-states')
    assert(live.some(s => s.botId === bot.id && s.conversationId === chat.id && s.phase === 'waiting'))
    if (item.text) {
      await reload()
      await contains(item.question)
      await fill('Your answer', item.answer)
      await screenshot('user-question', item.question)
      await click('Send answer')
    } else await click(item.answer)
    const reply = 'Recorded your selection for the delivery report: ' + item.answer + '.'
    await contains(reply)
    const { entries } = await invoke('conv:entries', { conversationId: chat.id, limit: 100 })
    const card = entries.find(e => e.text === item.question && e.meta?.userQuestion)
    assert.equal(card?.meta.userQuestion.status, 'answered')
    assert.equal(entries.filter(e => e.replyToId === card.id && e.author.kind === 'user' && e.text === item.answer).length, 1)
    assert.equal(entries.find(e => e.text === reply)?.meta?.turnId, card.meta.turnId)
  }
}

module.exports = { questionTurn, verifyQuestions }
