import { AreaChart, ChartColumn, ChartLine, ChartPie, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { TextInput } from '../ui/Field'
import { Button, IconButton } from '../ui/Button'
import type { ChartStyle } from './chart-model'
import { readChart, type ChartDraft } from './chart-editor'
import { DashboardChart } from './DashboardChart'

const styles = [
  { value:'bar', label:'Bar', icon:ChartColumn }, {value:'line', label:'Line', icon:ChartLine},
  { value:'area', label:'Area', icon:AreaChart }, {value:'donut', label:'Composition', icon:ChartPie}
] as const

export function ChartComposer({ draft, change, unit, livePreview = false }: {
  draft: ChartDraft; change: (value: ChartDraft) => void; unit: string; livePreview?: boolean
}) {
  const [preview, setPreview] = useState(false)
  const columns = draft.names.length
  const removeSeries = (i: number) => change({ ...draft, names:draft.names.filter((_,j) => j !== i),
    rows:draft.rows.map(row => ({ ...row, cells:row.cells.filter((_,j) => j !== i) })) })
  const setCell = (r: number, c: number, value: string) => change({ ...draft, rows:draft.rows.map((row,i) =>
    i !== r ? row : c === -1 ? { ...row, label:value } : { ...row, cells:row.cells.map((v,j) => j === c ? value : v) }) })
  let plot, issue
  if (preview) { try { plot=readChart(draft,unit) } catch (err) { issue=err instanceof Error ? err.message : String(err) } }
  return <div className="space-y-3">
    <fieldset><legend className="mb-1.5 text-[12.5px] font-medium text-fg-2">Chart style</legend><div className="flex flex-wrap gap-1.5">
      {styles.map(({ value, label, icon:Icon }) => <button type="button" key={value} aria-pressed={value===draft.style}
        className={'flex items-center gap-1.5 rounded-control border px-2.5 py-1.5 text-[12px] '+(value===draft.style ? 'border-focus bg-accent/10 text-accent-fg' : 'border-line text-fg-2 hover:bg-hover')}
        onClick={() => change({...draft,style:value as ChartStyle})}><Icon size={14} />{label}</button>)}
    </div></fieldset>
    <div className="overflow-auto rounded-lg border border-line"><table className="w-full text-[12px]">
      <thead className="bg-sunken text-left"><tr><th scope="col" className="min-w-24 px-2 py-2 font-medium">Category</th>
        {draft.names.map((name,j) => <th key={j} scope="col" className="min-w-24 px-1 py-1"><div className="flex items-center gap-1">
          <TextInput value={name} maxLength={64} aria-label={'Series '+(j+1)+' name'} onChange={e => change({...draft,names:draft.names.map((s,i) => j===i ? e.target.value : s)})} />
          {columns>1 && <IconButton size="sm" label={'Remove series '+(j+1)} icon={X} onClick={() => removeSeries(j)} />}
        </div></th>)}<th scope="col" className="sr-only">Row actions</th></tr></thead>
      <tbody>{draft.rows.map((row,i) => <tr key={i} className="border-t border-line-soft"><td className="p-1">
        <TextInput maxLength={80} aria-label={'Category '+(i+1)} value={row.label} placeholder="Category" onChange={e => setCell(i,-1,e.target.value)} />
      </td>{row.cells.map((value,j) => <td key={j} className="p-1"><TextInput aria-label={`Row ${i+1}, series ${j+1} value`} type="number" step="any" value={value}
        onChange={e => setCell(i,j,e.target.value)} /></td>)}<td className="p-1">
          <IconButton size="sm" icon={X} disabled={draft.rows.length===1} label={'Remove row '+(i+1)} onClick={() => change({...draft,rows:draft.rows.filter((_r,k)=>k!==i)})} /></td></tr>)}</tbody>
    </table></div>
    <p className="text-[11.5px] text-fg-2">Leave an unavailable value blank to show a gap.</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" icon={Plus} disabled={draft.rows.length===40} onClick={() => change({...draft,rows:[...draft.rows,{label:'',cells:draft.names.map(()=>'')}]})}>Add category</Button>
      <Button size="sm" icon={Plus} disabled={columns===4 || draft.style==='donut'} onClick={() => change({...draft,names:[...draft.names,'Series '+(columns+1)],rows:draft.rows.map(row => ({...row,cells:[...row.cells,'']}))})}>Add series</Button>
      {!livePreview && <Button size="sm" variant="ghost" onClick={() => setPreview(!preview)}>{preview?'Hide preview':'Preview chart'}</Button>}
    </div>
    {preview && (plot ? <DashboardChart chart={plot} label="Preview" /> : <p role="status" className="text-[12px] text-warn-fg">{issue}</p>)}
  </div>
}
