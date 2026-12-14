import { ChevronDown, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../ui/Button'
import { ListingCard } from './ListingCard'
import { collections, type Collection } from './collections'
import type { Listing, Scope } from './resources'

interface Props {
  onSelect: (row: Listing) => void
  busy: boolean
  arabic: boolean
}

function Section({ section: { title, items, preview }, ...props }: Props & { section: Collection }) {
  const [more, setMore] = useState(false)
  const [limit, setLimit] = useState(18)
  const canExpand = preview !== undefined && items.length > preview
  const showing = canExpand && !more ? preview : limit
  return <div className="space-y-3">
    {title && <h2 className="px-2 text-[17px] font-medium tracking-tight text-fg">
      {canExpand ? <button type="button" aria-expanded={more} onClick={() => setMore(!more)}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-md hover:text-fg-2">
        {title}
        {more ? <ChevronDown size={16} className="text-fg-3" /> : <ChevronRight size={16} className="text-fg-3" />}
      </button> : title}
    </h2>}
    <ul aria-label={title || 'Results'} className="grid grid-cols-1 gap-x-10 gap-y-2 @min-[650px]:grid-cols-2">
      {items.slice(0, showing).map(row => <ListingCard key={row.key} row={row} grouped={!!title} {...props} />)}
    </ul>
    {(!canExpand || more) && items.length > limit && <div className="flex justify-center pb-3">
      <Button onClick={() => setLimit(limit + 18)}>Show more · {items.length - limit} remaining</Button>
    </div>}
  </div>
}

export function DirectoryResults({ rows, browse, ...props }: Props & { rows: Listing[]; browse?: Scope }) {
  const sections = browse ? collections(rows, browse) : [{ title: '', items: rows }]
  return <div role="region" aria-label="Marketplace results" className="@container space-y-8">
    {sections.map(section => <Section key={section.title} section={section} {...props} />)}
  </div>
}
