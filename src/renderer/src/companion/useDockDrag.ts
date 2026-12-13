import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { CompanionBridge, CompanionMove } from '@shared/activity-companion'

export function useDockDrag(api?: CompanionBridge) {
  const gesture = useRef<{ id:number; x:number; y:number; moving:boolean } | null>(null)
  const suppressClick = useRef(false)
  const move = (action:CompanionMove) => { void api?.move(action).catch(()=>{}) }
  const point = (e:PointerEvent) => ({x:Math.round(e.screenX),y:Math.round(e.screenY)})
  const cancel = () => {
    if (!gesture.current) return
    if (gesture.current.moving) move({type:'cancel'})
    gesture.current=null
    suppressClick.current=true
  }
  return {
    ignoreClick: (detail: number) => {
      const ignore=detail!==0 && suppressClick.current
      suppressClick.current=false
      return ignore
    },
    handlers: {
      onPointerEnter: () => move({type:'enter'}),
      onPointerLeave: () => move({type:'leave'}),
      onPointerDown: (e:PointerEvent<HTMLButtonElement>) => {
        if (!e.isPrimary || e.button!==0) return
        suppressClick.current=false
        gesture.current={id:e.pointerId,...point(e),moving:false}
        e.currentTarget.setPointerCapture(e.pointerId)
      },
      onPointerMove: (e:PointerEvent<HTMLButtonElement>) => {
        const g=gesture.current
        if (!g || e.pointerId!==g.id) return
        const {x,y}=point(e)
        if (!g.moving) {
          if (Math.hypot(x-g.x,y-g.y)<6) return
          g.moving=true
          move({type:'start',x:g.x,y:g.y})
        }
        move({type:'move',x,y})
      },
      onPointerUp: (e:PointerEvent<HTMLButtonElement>) => {
        const g=gesture.current
        if (!g || g.id!==e.pointerId) return
        if (g.moving) { suppressClick.current=true; move({type:'finish',...point(e)}) }
        gesture.current=null
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onKeyDown: (e:KeyboardEvent<HTMLButtonElement>) => {
        if (e.key==='Escape' && gesture.current) { e.preventDefault(); cancel(); return }
        if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
        const direction = {ArrowLeft:'left',ArrowRight:'right',ArrowUp:'up',ArrowDown:'down',Home:'center'} as const
        const type = direction[e.key as keyof typeof direction]
        if (type) { e.preventDefault(); move({type}) }
      }
    }
  }
}
