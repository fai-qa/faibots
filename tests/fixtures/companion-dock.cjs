const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

// Electron dispatches the press/release on its own renderer. Desktop coordinates for the
// cross-monitor leg are simulated so this smoke never moves the operator's physical mouse.
async function moveCompanion({ overlay, main, area, panel, until, profile }) {
  const view = overlay.webContents
  const location = await panel('(() => {const r=document.querySelector(".activity").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+15)}})()')
  const before=overlay.getBounds()
  await panel('window.addEventListener("pointerdown",e=>{window.testPointerId=e.pointerId;window.testPointerStart={x:e.screenX,y:e.screenY,primary:e.isPrimary}},{capture:true,once:true});true')
  view.sendInputEvent({type:'mouseMove',...location})
  await until(()=>!overlay.isFocusable(),'passive launcher remains inactive under pointer')
  view.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...location})
  await until(()=>panel('Number.isInteger(window.testPointerId)'),'native launcher press')
  const target={screenX:area.x+25,screenY:area.y+Math.round(area.height*.3)}
  const pointer = type => panel('document.querySelector(".activity").dispatchEvent(new PointerEvent('+JSON.stringify(type)+',{...'+JSON.stringify(target)+',pointerId:window.testPointerId,isPrimary:true,buttons:1,bubbles:true}))')
  await pointer('pointermove')
  await until(()=>overlay.getBounds().x!==before.x || overlay.getBounds().y!==before.y,'window tracks drag during movement '+JSON.stringify({before,start:await panel('window.testPointerStart'),target}))
  await panel("window.faiCompanion.move({type:'leave'})")
  await pointer('pointerup')
  await until(()=>overlay.isFocusable(),'leaving the launcher during a drag restores focusability on release')
  await until(()=>overlay.getBounds().x===area.x,'left edge snap')
  view.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...location})
  assert(!main.isVisible() && !overlay.isFocused(),'a drag must not activate either window')
  assert(!await panel('Boolean(document.querySelector(".mini-chat"))'),'release must not open a chat')
  await until(()=>panel('document.querySelector("main").dataset.edge==="left" && document.querySelector(".pill").getBoundingClientRect().left===0'),'visible left capsule meets work area')

  const old=overlay.getBounds()
  await panel('document.querySelector(".activity").dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,altKey:true,key:"ArrowDown"}))')
  await until(()=>overlay.getBounds().y>old.y,'keyboard changes relative dock height')
  assert(!main.isVisible())
  const bounds=overlay.getBounds()
  writeFileSync(join(profile,'dock-smoke.json'),JSON.stringify(bounds))
}
module.exports={moveCompanion}
