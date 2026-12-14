import { AreaChart, CalendarRange, ChartColumn, ChartLine, ChartPie, FileDown, FileSpreadsheet, FileText, Presentation, Workflow } from 'lucide-react'
import type { DiagramStyle } from '../components/insights/visual-svg'
import type { ChartStyle } from '../components/insights/chart-model'

export const documentFormats = [
  ['docx', 'Word', FileText],
  ['xlsx', 'Excel', FileSpreadsheet],
  ['pptx', 'PowerPoint', Presentation],
  ['pdf', 'PDF', FileDown]
] as const

export const chartStyles = [
  { value:'bar', label:'Bar', icon:ChartColumn }, {value:'line', label:'Line', icon:ChartLine},
  { value:'area', label:'Area', icon:AreaChart }, {value:'donut', label:'Composition', icon:ChartPie}
] as const

export const visualModes = [['chart', 'Chart', ChartColumn], ['process', 'Process', Workflow], ['timeline', 'Timeline', CalendarRange]] as const

export type VisualStart = { mode: 'chart'; style: ChartStyle } | { mode: DiagramStyle }
