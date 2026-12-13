const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

async function chooseWorkflowAction(evaluate, click, name) {
  await evaluate('document.querySelector(\'summary[aria-label="All workflows"]\').click()')
  await click(name)
}

async function checkGallery({click,fill,evaluate,contains,screenshot}) {
  await screenshot('workflow-templates','Blank canvas')
  assert.equal(await evaluate('document.querySelectorAll(".wf-template-preview").length'),5)
  await click('Start from blank')
  assert.equal(await evaluate("document.querySelectorAll('[aria-label=\"Workflow editor\"] [data-workflow-node]').length"),1)
  assert.equal(await evaluate("!!document.querySelector('[role=dialog]')"),false,'Author in the page')
  await fill('Search steps', 'condition')
  await click('Condition')
  assert(await evaluate("!!document.querySelector('[data-workflow-node=condition] button')"))
  await click('Cancel')
  await click('Discard changes')
  await click('Start from blank')
  await click('Use an app')
  await contains('Connect an app to choose its actions here.')
  await fill('Step name','Draft app handoff')
  await click('Manage apps')
  await contains('Apps & connections')
  await click('Close settings')
  await contains('Connect an app to choose its actions here.')
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Step name\"]').value"),'Draft app handoff','Settings returns to the same unfinished step')
  await click('Save workflow')
  await contains('Choose a connected app and an action')
  await click('Cancel')
  await click('Discard changes')
  for (const [button, names] of [
    ['Try brief template',['Summarize the brief','Extract actions']],
    ['Use triage template',['Contains “urgent”?','Review urgent request']],
    ['Use handoff template',['Organize the notes','Write the handoff']],
    ['Use delivery template',['Draft the brief','Approve the brief','Deliver the approved brief']]
  ]) {
    await click(button)
    const labels = await evaluate("[...document.querySelectorAll('[aria-label=\"Execution order\"] strong')].map(e=>e.textContent)")
    for (const name of names) assert(labels.includes(name))
    if (button === 'Use delivery template') {
      await click('Edit Deliver the approved brief')
      await contains('Connect an app to choose its actions here.')
      await screenshot('workflow-delivery-template','Manage apps')
      await click('Save workflow')
      await contains('Choose a connected app and an action')
    }
    await click('Cancel')
  }
}

async function checkLibrary({workflow, view, profile, click, fill, evaluate, invoke, contains, until}) {
  const choose = label => chooseWorkflowAction(evaluate, click, label)
  const menu = async label => { await click('Workflow actions'); await click(label) }
  await choose('Workflow templates')
  await contains('Urgent request triage')
  await click('Back to canvas')
  await menu('Duplicate workflow')
  await click('Save workflow')
  const duplicate = await until(async () => (await invoke('workflows:list')).find(w=>w.name==='Copy of '+workflow.name),'independent copy')
  assert.notEqual(duplicate.id,workflow.id)
  await fill('Workflow name','Reviewed dispatch')
  await click('Save workflow')
  await until(async () => (await invoke('workflows:list')).some(item => item.id === duplicate.id && item.name === 'Reviewed dispatch'), 'renamed copy')
  assert.equal((await invoke('workflows:list')).find(w=>w.id===workflow.id).name,workflow.name)
  await menu('Export workflow')
  const text = await evaluate("document.querySelector('[role=dialog] textarea').value")
  const path = join(profile,'workflow-export.json')
  const downloaded = new Promise((resolve,reject) => {
    view.session.once('will-download',(_event, download)=>{
      download.setSavePath(path)
      download.once('done',(_ev,state)=>state==='completed'?resolve():reject(Error('Download '+state)))
    })
  })
  await click('Download JSON')
  await downloaded
  assert.equal(readFileSync(path,'utf8'),text)
  assert(!text.includes(workflow.id) && !text.includes(workflow.steps[0].botId))
  await choose('Import workflow')
  await fill('Workflow JSON',text)
  await click('Review workflow')
  assert.equal((await invoke('workflows:list')).length,2)
  await fill('Workflow name','Imported dispatch')
  await click('Save workflow')
  const imported = await until(async()=> (await invoke('workflows:list')).find(w=>w.name==='Imported dispatch'),'imported copy')
  assert.equal(imported.steps[0].botId,workflow.steps[0].botId)
  assert.equal((await invoke('workflows:runs',{id:imported.id})).length,0)
  await choose(workflow.name)
  await until(()=>evaluate("document.querySelector('[aria-label=\"Workflow name\"]')?.value === "+JSON.stringify(workflow.name)),'original selected workflow')
  await click('Workflow actions')
  await click('Move to folder')
  assert.equal(await evaluate("document.querySelectorAll('[aria-label=\"Workflow organization\"]').length"),1)
  await until(()=>evaluate("!!document.querySelector('input[placeholder=Unfiled]')"),'folder editor')
  await evaluate("document.querySelector('input[placeholder=Unfiled]').focus()")
  await view.insertText('Operations')
  await click('Save folder'); await contains('Operations')
  await until(async()=>(await invoke('workflows:list')).find(w=>w.id===workflow.id)?.folder==='Operations','saved folder')
  await click('Pause new runs'); await contains('Resume workflow')
  assert(await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Workflow paused')?.disabled"))
  await click('Resume workflow'); await contains('Pause new runs')
  await click('Close panel')
}
module.exports = {checkGallery,checkLibrary,chooseWorkflowAction}
