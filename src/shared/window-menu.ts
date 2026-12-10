export const windowMenus = ['File','Edit','View','Window'] as const
export type WindowMenu = typeof windowMenus[number]
export type WindowCommand = 'new-chat' | 'settings' | 'commands'
export interface WindowMenuBridge {
  open(menu: WindowMenu, x: number, y: number): Promise<void>
  onCommand(listener: (command: WindowCommand) => void): () => void
}
