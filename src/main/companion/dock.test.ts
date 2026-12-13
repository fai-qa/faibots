import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dockAt, dockLayout, readDock, writeDock } from './dock'

describe('companion dock placement', () => {
  const area = {x:-1400,y:60,width:1400,height:900}
  it('starts flush right and centered within the working area, including negative monitor coordinates', () => {
    expect(dockLayout(area)).toEqual({bounds:{x:-76,y:438,width:76,height:144},view:{side:'right',offset:0}})
    expect(dockLayout({x:50,y:20,width:35,height:80},true).bounds).toEqual({x:50,y:20,width:35,height:80})
  })
  it('snaps to the nearest side and clamps the launcher height to the usable screen', () => {
    expect(dockAt(area,4,-1399,-500)).toEqual({displayId:4,side:'left',fraction:0})
    expect(dockAt(area,4,-10,7000)).toEqual({displayId:4,side:'right',fraction:1})
    expect(dockAt(area,4,-700,510)).toEqual({displayId:4,side:'right',fraction:.5})
  })
  it.each([0,.15,.5,.85,1])('keeps the capsule anchored as preview and chat expand at %s', fraction => {
    const dock = {side:'left' as const,fraction}
    const small=dockLayout(area,false,false,dock)
    for (const [wide,chat] of [[true,false],[false,true]]) {
      const {bounds,view}=dockLayout(area,wide,chat,dock)
      expect(bounds.x).toBe(area.x)
      expect(bounds.y).toBeGreaterThanOrEqual(area.y)
      expect(bounds.y+bounds.height).toBeLessThanOrEqual(area.y+area.height)
      expect(Math.abs(bounds.y+bounds.height/2+view.offset - (small.bounds.y+small.bounds.height/2))).toBeLessThanOrEqual(1)
    }
  })
  it('restores only a valid setting and survives unreadable or out-of-range saved data', () => {
    const dir=mkdtempSync(join(tmpdir(),'companion-dock-test-')), file=join(dir,'position.json')
    try {
      expect(readDock(file)).toBeUndefined()
      const moved={side:'left' as const,displayId:-2,fraction:.8}
      writeDock(file,moved)
      expect(readDock(file)).toEqual(moved)
      writeDock(file,{...moved,fraction:1.3})
      expect(readDock(file)?.fraction).toBe(1)
      for (const invalid of ['?','{}','{"displayId":3,"side":"bottom","fraction":0}']) {
        writeFileSync(file,invalid);expect(readDock(file)).toBeUndefined()
      }
    } finally { rmSync(dir,{recursive:true,force:true}) }
  })
})
