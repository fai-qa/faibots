import { AreaChart, CalendarRange, ChartColumn, ChartLine, ChartPie, FileDown, FileSpreadsheet, FileText, Presentation, Workflow } from 'lucide-react'
import type { DiagramStyle } from '../components/insights/visual-svg'
import type { ChartStyle } from '../components/insights/chart-model'

export const documentFormats = [
  ['docx', 'Word', FileText],
  ['xlsx', 'Excel', FileSpreadsheet],
  ['pptx', 'PowerPoint', Presentation],
  ['pdf', 'PDF', FileDown]
] as const

// Commands and Marketplace use the same formats as the local save buttons.
// Creating a file starts empty. Exporting a conversation is a separate action.
const fileTasks = {
  docx: { noun: 'document', detail: 'Turn your text, headings and lists into an editable document offline.',
    arabic: 'مستند وورد من نص تكتبه أو تلصقه.', terms: 'كتابة خطاب تقرير' },
  xlsx: { noun: 'workbook', detail: 'Paste a spreadsheet or CSV with headers to make a new workbook offline.',
    arabic: 'جدول بيانات إكسل من صفوف تلصقها مع أسماء الأعمدة.', terms: 'اكسل مصنف TSV' },
  pptx: { noun: 'presentation', detail: 'Turn an outline into editable slides offline. Start with your text or an example.',
    arabic: 'عرض تقديمي بشرائح قابلة للتعديل من النص والعناوين.', terms: 'بوربوينت باوربوينت شرائح slide deck' },
  pdf: { noun: 'document', detail: 'Create a PDF on this computer from text you write or paste.',
    arabic: 'ملف PDF من نص تكتبه أو تلصقه على هذا الجهاز.', terms: 'طباعة مستند' }
}

export const newFiles = documentFormats.map(([format, name, icon]) => {
  const { noun, detail, arabic, terms } = fileTasks[format]
  return { format, title: name + ' ' + noun, icon, detail, arabic, keywords: [format, arabic, terms].join(' ') }
})

export const chartStyles = [
  { value:'bar', label:'Bar', icon:ChartColumn }, {value:'line', label:'Line', icon:ChartLine},
  { value:'area', label:'Area', icon:AreaChart }, {value:'donut', label:'Composition', icon:ChartPie}
] as const

export const visualModes = [['chart', 'Chart', ChartColumn], ['process', 'Process', Workflow], ['timeline', 'Timeline', CalendarRange]] as const

export type VisualStart = { mode: 'chart'; style: ChartStyle } | { mode: DiagramStyle }
