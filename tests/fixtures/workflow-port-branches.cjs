const assert = require('node:assert/strict')
const { chooseWorkflowAction } = require('./workflow-library.cjs')

function dragPoints(sourceName, portKind) {
  const stage = document.querySelector('[aria-label="Workflow canvas"]')
  const node = [...stage.querySelectorAll('[data-workflow-node]')].find(el => el.querySelector('.wf-node-name')?.textContent === sourceName)
  const port = node?.querySelector('[data-source-port="' + portKind + '"]')
  if (!port) return null
  const rect = stage.getBoundingClientRect(), socket = port.getBoundingClientRect()
  const start = {x:socket.x+socket.width/2, y:socket.y+socket.height/2}
  if (!port.contains(document.elementFromPoint(start.x,start.y))) return null
  const row = portKind === 'otherwise' ? 0.70 : 0.26
  const candidates = [[0.64,row],[0.72,row],[0.48,row],[0.64,row-0.12],[0.44,0.54]]
  const target = candidates.map(([column,line])=>({x:rect.x+rect.width*column,y:rect.y+rect.height*line})).find(point => {
    const hit = document.elementFromPoint(point.x,point.y)
    return stage.contains(hit) && !hit.closest('button,[data-node-key]') && Math.hypot(point.x-start.x,point.y-start.y)>50
  })
  if (!target) return null
  const {x,y} = target
  const world = stage.querySelector('.wf-world')
  const origin = world.getBoundingClientRect(), scale = new DOMMatrix(getComputedStyle(world).transform).a
  return {start, x, y, worldX:(x-origin.left)/scale, worldY:(y-origin.top)/scale}
}

async function checkPortBranches({view, click, fill, contains, evaluate, invoke, until, reload, screenshot}) {
  const title = 'Delivery approval route', condition = 'Route by urgency'
  const rush = 'Approve rush delivery', standard = 'Review standard delivery'
  await chooseWorkflowAction(evaluate,click,'New workflow')
  await fill('Workflow name',title)
  await click('Close step picker')
  const palette = '[role="dialog"][aria-label="Add connected step"]'
  const canvasNodes = () => evaluate('document.querySelectorAll("[data-workflow-node]").length')
  async function drop(source, port, choice, cancel = false) {
    await click('Fit workflow')
    view.debugger.attach('1.3')
    try {
      let last
      const point = await until(async () => {
        const next = await evaluate(`(${dragPoints.toString()})(${JSON.stringify(source)},${JSON.stringify(port)})`)
        const stable = next && last && JSON.stringify(next) === JSON.stringify(last)
        last = next
        return stable && next
      }, 'visible ' + port + ' port on ' + source)
      const send = (type,x,y,extra) => view.debugger.sendCommand('Input.dispatchMouseEvent',{type,x,y,...extra})
      await send('mouseMoved',point.start.x,point.start.y)
      await send('mousePressed',point.start.x,point.start.y,{button:'left',buttons:1,clickCount:1})
      await send('mouseMoved',point.x,point.y,{buttons:1})
      await until(() => evaluate('!!document.querySelector(".wf-live-wire")'), 'live wire follows the cursor')
      await send('mouseReleased',point.x,point.y,{button:'left',clickCount:1})
      await until(() => evaluate(`!!document.querySelector(${JSON.stringify(palette)})`), 'on-canvas connection chooser')
      const placement = await evaluate(`(() => {const menu=document.querySelector(${JSON.stringify(palette)}).getBoundingClientRect();return {left:menu.left,right:menu.right,top:menu.top,bottom:menu.bottom,wire:!!document.querySelector('.wf-live-wire')} })()`)
      assert(placement.wire, 'Wire stays visible while choosing a step')
      assert(point.x >= placement.left-24 && point.x <= placement.right+24 && point.y >= placement.top-24 && point.y <= placement.bottom+24,
        'Choice menu opens at the pointer '+JSON.stringify({x:point.x,y:point.y,placement}))
      if (cancel) {
        await screenshot('workflow-port-picker','Request approval')
        for (const type of ['keyDown','keyUp']) await view.debugger.sendCommand('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
        await until(() => evaluate(`!document.querySelector(${JSON.stringify(palette)}) && !document.querySelector('.wf-live-wire')`), 'Escape removes pending connection')
        return
      }
      const option = `[...document.querySelector(${JSON.stringify(palette)}).querySelectorAll('[role="option"]')].find(el=>el.getAttribute('aria-label')===${JSON.stringify(choice)} || el.innerText.includes(${JSON.stringify(choice)}))`
      await fill('Search connected steps',choice)
      await until(() => evaluate(`!!(${option})`), choice + ' in connection chooser')
      const target = await evaluate(`(() => { const rect=(${option}).getBoundingClientRect();return {x:rect.left+rect.width/2,y:rect.top+rect.height/2} })()`)
      await send('mouseMoved',target.x,target.y)
      await send('mousePressed',target.x,target.y,{button:'left',buttons:1,clickCount:1})
      await send('mouseReleased',target.x,target.y,{button:'left',clickCount:1})
      await until(() => evaluate(`!document.querySelector(${JSON.stringify(palette)})`),'choice applied and chooser closed')
      const added = await until(() => evaluate(`(() => {
        const node = document.querySelector('[data-workflow-node][data-selected]')
        return node && {x:node.offsetLeft,y:node.offsetTop,height:node.offsetHeight}
      })()`), 'new selected node')
      assert(Math.abs(added.x-point.worldX) <= 2 && Math.abs(added.y+added.height/2-point.worldY) <= 2,
        'The new incoming socket lands at the pointer in graph coordinates')
      return {x:added.x,y:added.y}
    } finally { view.debugger.detach() }
  }
  await drop('Run input','next','Condition')
  await fill('Step name',condition)
  await fill('If the result contains','rush')
  await click('Close step settings')
  await drop(condition,'next','Request approval')
  await fill('Step name',rush)
  await click('Close step settings')
  const count = await canvasNodes()
  await drop(condition,'otherwise','Request approval',true)
  assert.equal(await canvasNodes(),count,'Cancelling a pending branch never adds a step')
  const placement = await drop(condition,'otherwise','Request approval')
  await fill('Step name',standard)
  await click('Save workflow')
  const flow = await until(async () => (await invoke('workflows:list')).find(item=>item.name===title), 'saved condition routes')
  const branch = flow.steps.find(s=>s.name===condition), alternative = flow.steps.find(s=>s.name===standard)
  assert.equal(branch.otherwise, alternative.id, 'The alternate port changes the executable branch target')
  await reload()
  await click('Workflows')
  await until(() => evaluate('!!document.querySelector(\'summary[aria-label="All workflows"]\')'), 'workflow library after branch reload')
  await chooseWorkflowAction(evaluate,click,title)
  const reopened = await until(() => evaluate(`(() => {
    const el=[...document.querySelectorAll('[data-node-key]')].find(node=>node.dataset.nodeKey===${JSON.stringify('step:'+alternative.id)})
    return el && {x:el.offsetLeft,y:el.offsetTop}
  })()`), 'reopened alternate node position')
  assert.deepEqual(reopened,placement)
  const detail = id => invoke('workflows:run',{runId:id})
  for (const [input, expected, skipped] of [['rush delivery',rush,standard],['ordinary delivery',standard,rush]]) {
    await click('Run workflow')
    await fill('Run input',input)
    await click('Start run')
    const waiting = await until(async () => (await invoke('workflows:runs',{id:flow.id})).find(r=>r.status==='waiting'), 'correct branch waits')
    const active = await detail(waiting.id)
    assert.equal(active.steps[active.cursor].name,expected,'Only the intended approval may pause this route')
    await click('Approve and continue')
    const finished = await until(async () => {const run=await detail(active.id);return run.status==='completed'&&run}, expected+' finishes without another approval')
    const statuses = Object.fromEntries(finished.steps.map((step,i)=>[step.name,finished.receipts[i].status]))
    assert.deepEqual(statuses,{[condition]:'done',[expected]:'done',[skipped]:'skipped'})
    assert.equal(finished.input,input)
    await until(() => evaluate('document.querySelector(\'[aria-label="Run details"] h4\')?.textContent === "Completed"'), 'completed branch visible in run history')
  }
  return { match:rush, otherwise:standard, placement }
}

module.exports = {checkPortBranches}
