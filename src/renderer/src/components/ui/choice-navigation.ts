import type { KeyboardEvent } from 'react'

/** One Tab stop per choice group. Arrow keys follow the visual order and select the focused option. */
export function navigateChoices(event: KeyboardEvent<HTMLElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return
  const group = event.currentTarget
  const options = Array.from(group.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)'))
  const current = options.indexOf(event.target as HTMLButtonElement)
  if (current === -1) return
  const radio = group.getAttribute('role') === 'radiogroup'
  let next: number
  switch (event.key) {
    case 'ArrowLeft': next = current - 1; break
    case 'ArrowRight': next = current + 1; break
    case 'ArrowUp': if (!radio) return; next = current - 1; break
    case 'ArrowDown': if (!radio) return; next = current + 1; break
    case 'Home': next = 0; break
    case 'End': next = options.length - 1; break
    default: return
  }
  event.preventDefault()
  const target = options[(next + options.length) % options.length]!
  target.focus()
  target.click()
}
