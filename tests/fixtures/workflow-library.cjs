const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

async function checkGallery({click,evaluate,screenshot}) {
  await screenshot('workflow-templates','Blank canvas')
  assert.equal(await evaluate('document.querySelectorAll(".wf-template-preview").length'),4)
  await click('Start from blank')
  assert.equal(await evaluate("document.querySelector('[role=dialog]').querySelectorAll('[data-workflow-node]').length"),1)
  await click('Add condition')
  assert(await evaluate("!!document.querySelector('[role=dialog] [data-workflow-node=condition] button')"))
  await click('Cancel')
  for (const [button, names] of [
    ['Try brief template',['Summarize the brief','Extract actions']],
    ['Use triage template',['Contains “urgent”?','Review urgent request']],
    ['Use handoff template',['Organize the notes','Write the handoff']]
  ]) {
    await click(button)
    const labels = await evaluate("[...document.querySelectorAll('[role=dialog] .wf-name')].map(e=>e.textContent)")
    for (const name of names) assert(labels.includes(name))
    await click('Cancel')
  }
}

async function checkLibrary({workflow, view, profile, click, fill, evaluate, invoke, contains, until}) {
  const menu = async label => {
    await evaluate("document.querySelector('summary[aria-label=\"Workflow actions\"]').click()")
    await click(label)
  }
  await click('Workflow templates')
  await contains('Urgent request triage')
  await click('Workflow templates')
  await menu('Duplicate workflow')
  await click('Save workflow')
  const duplicate = await until(async () => (await invoke('workflows:list')).find(w=>w.name==='Copy of '+workflow.name),'independent copy')
  assert.notEqual(duplicate.id,workflow.id)
  await menu('Rename workflow')
  await fill('Workflow name','Reviewed dispatch')
  await click('Save workflow')
  await contains('Reviewed dispatch')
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
  await click('Import workflow')
  await fill('Workflow JSON',text)
  await click('Review workflow')
  assert.equal((await invoke('workflows:list')).length,2)
  await fill('Workflow name','Imported dispatch')
  await click('Save workflow')
  const imported = await until(async()=> (await invoke('workflows:list')).find(w=>w.name==='Imported dispatch'),'imported copy')
  assert.equal(imported.steps[0].botId,workflow.steps[0].botId)
  assert.equal((await invoke('workflows:runs',{id:imported.id})).length,0)
  await click(workflow.name)
  await until(()=>evaluate("document.querySelector('article h2')?.textContent === "+JSON.stringify(workflow.name)),'original selected workflow')
  await click('Move to folder')
  assert.equal(await evaluate("document.querySelectorAll('[aria-label=\"Workflow organization\"]').length"),1)
  await until(()=>evaluate("!!document.querySelector('input[placeholder=Unfiled]')"),'folder editor')
  await evaluate("document.querySelector('input[placeholder=Unfiled]').focus()")
  await view.insertText('Operations')
  await click('Save folder'); await contains('Operations')
  await until(async()=>(await invoke('workflows:list')).find(w=>w.id===workflow.id)?.folder==='Operations','saved folder')
  await click('Pause new runs'); await contains('Resume workflow')
  assert(await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Run workflow')?.disabled"))
  await click('Resume workflow'); await contains('Pause new runs')
}
module.exports = {checkGallery,checkLibrary}
