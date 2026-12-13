const assert = require('node:assert/strict')
const { checkGallery, checkLibrary, chooseWorkflowAction } = require('./workflow-library.cjs')

// Chromium computes theme colors (including color-mix). Composite the actual
// inspector backgrounds on a single pixel before checking each text color.
function readStepPanel() {
  const result = document.querySelector('[aria-label="Step result"]')
  const panel = document.querySelector('[aria-label="Step settings"]')
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', {willReadFrequently:true})
  const pixelLuminance = () => Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3)
    .map(byte => byte / 255).map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
    .reduce((sum,value,i) => sum + value * [0.2126,0.7152,0.0722][i],0)
  const paint = color => { ctx.fillStyle = color; ctx.fillRect(0,0,1,1) }
  const samples = Array.from(result.querySelectorAll('strong,[role=status],time,p')).map(node => {
    const ancestors = []
    for (let el = node; el; el = el.parentElement) ancestors.unshift(el)
    paint('white')
    for (const el of ancestors) paint(getComputedStyle(el).backgroundColor)
    const background = pixelLuminance()
    paint(getComputedStyle(node).color)
    const foreground = pixelLuminance()
    return { element:node.tagName.toLowerCase(), ratio:(Math.max(foreground,background) + 0.05) / (Math.min(foreground,background) + 0.05) }
  })
  const rect = result.getBoundingClientRect()
  const lowest = samples.reduce((a,b) => a.ratio < b.ratio ? a : b)
  return { width:innerWidth, fits:rect.x >= 0 && rect.right <= innerWidth + 1 && panel.scrollWidth <= panel.clientWidth + 1,
    contrast:lowest.ratio, element:lowest.element }
}

// Synthetic workspace and model. All changes happen through the shipped renderer.
async function checkWorkflowStudio({ view, profile, renderer, until, reload, screenshot, input, output, workflowTitle }) {
  const { route, click, fill, contains, evaluate, invoke } = renderer(view)
  const taskName = 'Prepare pickup confirmation'
  const reviewName = 'Approve dispatch'
  const nodePosition = () => evaluate(`(() => {
    const node = document.querySelector('[data-workflow-node="task"]')
    return node && {x:node.offsetLeft, y:node.offsetTop}
  })()`)
  await route('Workflows')
  await checkGallery({ click, fill, evaluate, contains, screenshot })
  await click('Start from blank')
  await fill('Workflow name', workflowTitle)
  await click('Request approval')
  await fill('Step name', reviewName)
  await click('Insert step before ' + reviewName)
  await click('Ask a bot')
  await fill('Step name', taskName)
  await fill('Instructions', 'Confirm the pickup location.')
  await click('Close step settings')
  await click('Connect output from Run input')
  await click('Connect to ' + taskName)
  await click('Fit workflow')
  const win = require('electron').BrowserWindow.fromWebContents(view)
  win.focus()
  view.focus()
  await until(() => evaluate('document.hasFocus()'), 'native workflow window receives focus')
  async function dragTask(handle,dx,dy) {
    const before = await nodePosition()
    const originOfTask = () => evaluate(`(() => {
      const node = document.querySelector('[data-workflow-node="task"] .wf-card-button')
      const box = node.querySelector(${JSON.stringify(handle)}).getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2
      return { x, y, width:box.width, height:box.height, hit: node.contains(document.elementFromPoint(x, y)) }
    })()`)
    view.debugger.attach('1.3')
    try {
      let last, stable = 0
      const origin = await until(async () => {
        const point = await originOfTask()
        stable = last && JSON.stringify(last) === JSON.stringify(point) && point.hit ? stable+1 : 0
        last = point
        return stable >= 2 && point
      },'canvas settles after the inspector closes and fit completes')
      await evaluate(`(() => {
        window.__workflowPointerTrace = []
        window.__workflowPointerProbe = new AbortController()
        for (const type of ['pointerdown','pointermove','pointerup','pointercancel','gotpointercapture','lostpointercapture','dragstart']) {
          document.addEventListener(type,e => {
            if (window.__workflowPointerTrace.length >= 30) return
            const node=e.target.closest?.('[data-node-key]')
            const bounds=node?.getBoundingClientRect()
            const row={type,ms:Math.round(e.timeStamp),pointer:e.pointerId,buttons:e.buttons,x:e.clientX,y:e.clientY,
              target:e.target.tagName,node:node?.dataset.nodeKey,capture:typeof e.pointerId==='number' && e.target.hasPointerCapture?.(e.pointerId),
              focused:document.hasFocus(),bounds:bounds && [bounds.x,bounds.y,bounds.width,bounds.height],prevented:e.defaultPrevented}
            window.__workflowPointerTrace.push(row)
            setTimeout(() => { row.prevented=e.defaultPrevented },0)
          }, {capture:true,signal:window.__workflowPointerProbe.signal})
        }
      })()`)
      const sendMouse = (type, x, y, options) => view.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, ...options })
      await sendMouse('mouseMoved',origin.x,origin.y)
      await sendMouse('mousePressed',origin.x,origin.y,{button:'left',buttons:1,clickCount:1})
      await sendMouse('mouseMoved',origin.x+12,origin.y+9,{buttons:1})
      try { await until(() => evaluate('!!document.querySelector(\'[data-workflow-node="task"][data-lifting]\')'), 'pointer lifted the selected task',3000) }
      catch (error) { throw Error('Native drag at '+JSON.stringify(origin)+' received '+JSON.stringify(await evaluate('window.__workflowPointerTrace')),{cause:error}) }
      await sendMouse('mouseMoved',origin.x+dx,origin.y+dy,{buttons:1})
      await sendMouse('mouseReleased',origin.x+dx,origin.y+dy,{button:'left',clickCount:1})
    } finally {
      await evaluate('window.__workflowPointerProbe?.abort()')
      view.debugger.detach()
    }
    return await until(async () => {
      const point = await nodePosition()
      return point && point.x > before.x + 5 && point.y > before.y + 5 && point
    }, 'pointer repositioned task from '+handle)
  }
  await dragTask('.wf-node-name',48,40)
  const moved = await dragTask('.wf-stamp svg',26,22)
  assert.equal(await evaluate('!!document.querySelector(\'[aria-label="Step settings"]\')'),false,'Dragging an icon moves the card without opening its inspector')
  const tap = await evaluate(`(() => {
    const box=document.querySelector('[data-workflow-node="task"] .wf-node-name').getBoundingClientRect()
    return {x:box.x+box.width/2,y:box.y+box.height/2}
  })()`)
  view.debugger.attach('1.3')
  try {
    await view.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',...tap,button:'left',buttons:1,clickCount:1})
    await view.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',...tap,button:'left',clickCount:1})
    await until(() => evaluate(`document.querySelector('[aria-label="Step name"]')?.value === ${JSON.stringify(taskName)}`),'short click on task title opens its inspector')
  } finally { view.debugger.detach() }
  await click('Close step settings')
  await screenshot('workflow-canvas','Approve dispatch')
  await click('Save workflow')
  const workflow = await until(async () => (await invoke('workflows:list')).find(item => item.name === workflowTitle), 'saved workflow')
  assert.deepEqual(workflow.steps.map(step => step.kind), ['task', 'review'], 'Inserting on the wire changes execution order')
  assert.equal(workflow.steps[0].source, 'input', 'Canvas connection updates the task input actually used by the engine')
  assert.equal(workflow.steps[0].prompt, 'Confirm the pickup location.')
  await checkLibrary({ workflow, view, profile, click, fill, evaluate, invoke, contains, until })
  await reload()
  await click('Workflows')
  await until(() => evaluate('!!document.querySelector(\'summary[aria-label="All workflows"]\')'), 'workflow switcher after reload')
  await chooseWorkflowAction(evaluate, click, workflowTitle)
  await until(() => evaluate(`document.querySelector('[aria-label="Workflow name"]')?.value === ${JSON.stringify(workflowTitle)}`), 'reopened workflow')
  assert.deepEqual(await nodePosition(), moved, 'Draft drag position survives saving, switching workflows and reloading Electron')
  assert.equal(await evaluate('document.querySelectorAll(\'[aria-label="Execution order"] > li\').length'),4)
  await click('Edit ' + taskName)
  const frame = () => evaluate(`(() => {
    const stage = document.querySelector('[aria-label="Workflow canvas"]')
    const board = stage.getBoundingClientRect()
    const nodes = [...stage.querySelectorAll('[data-workflow-node]')].map(el => {
      const box = el.getBoundingClientRect()
      return {name:el.dataset.workflowNode, x:box.left, right:box.right}
    })
    return {width:innerWidth, left:board.left, right:board.right, zoom:stage.querySelector('[aria-label="Canvas zoom"]')?.value, nodes}
  })()`)
  try {
    await until(async () => {const visible=await frame();return visible.nodes.every(n=>n.x >= visible.left-1 && n.right <= visible.right+1)},
      'short workflow still fits when its inspector opens',5000)
  } catch (error) { throw Error('Inspector layout '+JSON.stringify(await frame()),{cause:error}) }
  const { theme: startingTheme } = await invoke('settings:get')
  for (const theme of ['light','dark']) {
    await invoke('settings:update',{theme})
    await until(() => evaluate(`document.documentElement.classList.contains('dark') === ${theme === 'dark'}`), theme + ' workflow appearance')
    await screenshot('workflow-studio-' + theme, 'Instructions')
  }
  await invoke('settings:update',{theme:startingTheme})
  await click('Close step settings')
  await click('Run workflow')
  await fill('Run input', input)
  await click('Start run')
  const history = () => invoke('workflows:runs', { id: workflow.id })
  const waiting = await until(async () => (await history()).find(run => run.status === 'waiting'), 'owner review', 35_000)
  await contains(output)
  await contains('Approve and continue')
  await screenshot('workflow-review', 'Approve and continue')
  await click('Approve and continue')
  const detail = runId => invoke('workflows:run', { runId })
  const run = await until(async () => {
    const item = await detail(waiting.id)
    return item.status === 'completed' && item
  }, 'completed workflow')
  assert.deepEqual(run.receipts.map(r => r.status), ['done','done'])
  assert.equal(run.output, output)
  assert(run.receipts[0].conversationId)

  async function replayStep(index, expectedInput, expectedStatus) {
    const step = workflow.steps[index]
    await click('Edit ' + step.name)
    await click('Test step')
    await click('Use last input')
    await until(() => evaluate(`document.querySelector('[aria-label="Start a run"] textarea')?.value === ${JSON.stringify(expectedInput)}`), 'prior input for '+step.name)
    await click('Run this step')
    const entry = await until(async () => (await history()).find(item => item.testStepId === step.id && item.status === expectedStatus), 'isolated '+step.name,35_000)
    await contains('Step test')
    const test = await detail(entry.id)
    assert.deepEqual(test.steps.map(item => item.id), [step.id], 'No upstream or downstream step was scheduled')
    assert.equal(test.input, expectedInput)
    assert.equal(test.receipts.length, 1)
    return test
  }
  const test = await replayStep(0, input, 'completed')
  assert.equal(test.output, output)
  await screenshot('workflow-step-result','Step test')
  await click('Edit ' + taskName)
  await until(() => evaluate(`document.querySelector('[aria-label="Step result"]')?.innerText.includes(${JSON.stringify(output)})`), 'selected step shows its actual test output')
  assert(await evaluate("document.querySelector('[aria-label=\"Step result\"]').innerText.includes('Step test')"))
  const markedNodes = await evaluate(`[...document.querySelectorAll('[data-workflow-node] .wf-receipt')].map(el => ({ kind:el.closest('[data-workflow-node]').dataset.workflowNode, status:el.dataset.status }))`)
  assert.deepEqual(markedNodes, [{kind:'task',status:'done'}], 'Only the tested step receives a result on the canvas')
  await screenshot('workflow-step-on-canvas','Step test')
  const originalSize = win.getContentSize()
  const panelChecks = []
  try {
    win.setContentSize(900,700)
    await until(() => evaluate('window.innerWidth <= 930'), 'narrow native window')
    for (const theme of ['light','dark']) {
      await invoke('settings:update',{theme})
      await until(() => evaluate(`document.documentElement.classList.contains('dark') === ${theme === 'dark'}`), theme + ' step result')
      const check = await evaluate(`(${readStepPanel.toString()})()`)
      assert(check.fits, 'Selected step result must fit the narrow window in ' + theme)
      assert(check.contrast >= 4.5, 'Step result '+check.element+' contrast in '+theme+': '+check.contrast)
      panelChecks.push({theme,...check})
      await screenshot('workflow-step-narrow-'+theme,'Step test')
    }
  } finally { win.setContentSize(...originalSize); await invoke('settings:update',{theme:startingTheme}) }
  await click('Edit ' + reviewName)
  assert.equal(await evaluate('!!document.querySelector(\'[aria-label="Step result"]\')'),false,'Untested approval does not inherit its previous run receipt')
  const review = await replayStep(1, output, 'waiting')
  await click('Decline')
  await until(async () => (await detail(review.id)).status === 'cancelled','stopped isolated approval')
  assert.deepEqual(await detail(run.id),run,'Testing never mutates the previous full run')
  assert.equal((await history()).filter(item => !item.testStepId).length,1,'Step tests never start another full workflow')
  const branches = await require('./workflow-port-branches.cjs').checkPortBranches({
    view,click,fill,contains,evaluate,invoke,until,reload,screenshot
  })
  return { fullRun:run.status, output:run.output, isolatedTests:2, savedDrag:moved, panelChecks, branches }
}

module.exports = { checkWorkflowStudio }
