import { Globe } from 'lucide-react'

// Only bundled assets can supply an icon. A connection name is never an image URL.
const files = import.meta.glob<string>('../../assets/app-brands/*.{svg,png,ico}', {
  eager: true, import: 'default', query: '?url'
})
const logos = new Map(Object.entries(files).map(([path, src]) => [
  path.slice(path.lastIndexOf('/') + 1, path.lastIndexOf('.')), src
]))

/** The adjacent app name labels each icon. Artwork is bundled for offline browsing. */
export function AppBrandIcon({ id, size = 24 }: { id: string; size?: number }) {
  const src = logos.get(id)
  if (!src) return <Globe size={size} aria-hidden="true" />
  return <img src={src} alt="" aria-hidden="true" width={size} height={size}
    className={id === 'github' ? 'rounded bg-white p-0.5 object-contain' : 'rounded-[20%] object-contain'} />
}
