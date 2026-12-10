import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { Rectangle } from 'electron'
import type { CompanionDockView } from '@shared/activity-companion'

export const COMPANION_WIDTH = 76
export const COMPANION_HEIGHT = 144
export interface DockSetting { displayId: number; side: 'left' | 'right'; fraction: number }
export const centered = { side: 'right', fraction: .5 } as const
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

export function dockAt(area: Rectangle, displayId: number, x: number, centerY: number): DockSetting {
  const h = Math.min(area.height, COMPANION_HEIGHT)
  const travel = area.height - h
  return { displayId, side: x < area.x + area.width / 2 ? 'left' : 'right',
    fraction: travel ? clamp((centerY - area.y - h/2)/travel, 0, 1) : .5 }
}

export function dockLayout(area: Rectangle, expanded = false, chat = false, dock: Pick<DockSetting,'side'|'fraction'> = centered) {
  const width = Math.min(area.width, chat ? 484 : expanded ? 294 : COMPANION_WIDTH)
  const height = Math.min(area.height, chat ? 478 : COMPANION_HEIGHT)
  const h = Math.min(area.height, COMPANION_HEIGHT)
  const center = area.y + h/2 + dock.fraction * (area.height - h)
  const y = clamp(Math.floor(center - height/2), area.y, area.y + area.height - height)
  const bounds = { x: dock.side === 'right' ? area.x + area.width - width : area.x, y, width, height }
  const view: CompanionDockView = { side: dock.side, offset: Math.round(center - y - height/2) }
  return { bounds, view }
}

export function readDock(path: string): DockSetting | undefined {
  try {
    const data: unknown = JSON.parse(readFileSync(path,'utf8'))
    if (!data || typeof data !== 'object') return
    const { displayId, side, fraction } = data as Partial<DockSetting>
    if (!Number.isSafeInteger(displayId) || (side !== 'right' && side !== 'left') || typeof fraction !== 'number' || !Number.isFinite(fraction)) return
    return { displayId: displayId!, side, fraction: clamp(fraction,0,1) }
  } catch { return }
}

// Save only after an intentional move. A torn write leaves the previous position intact.
export function writeDock(path: string, value: DockSetting) {
  writeFileSync(path+'.tmp', JSON.stringify(value), 'utf8')
  renameSync(path+'.tmp',path)
}
