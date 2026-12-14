import { AtSign, BookOpen, ChartColumn, ClipboardList, FileDown, Languages, Paperclip, PenLine, Scan, Search, Workflow } from 'lucide-react'
import type { Bot } from '@shared/domain'
import { chartStyles, documentFormats, visualModes, type VisualStart } from '../lib/output-options'
import type { FileFormat } from '../lib/office/download'
import { openDetails, useUi } from '../store/ui'
import { commandIndex, type Command, type CommandModule } from './registry'
import { navigationCommands } from './navigation'
import type { CommandResources } from './useCommandResources'

export interface ComposerCommands extends CommandResources {
  lead?: Bot
  onShare?: (format?: FileFormat) => void
  full: boolean
  insert: (text: string, discover?: boolean) => void
  attach: () => void
  capture: () => void
  visual: (start: VisualStart) => void
}

function chatCommands(ctx: ComposerCommands): Command[] {
  const chat = ctx.onShare ? undefined : 'Open a conversation first.'
  const full = ctx.full ? 'Remove a file before attaching another.' : undefined
  return [
    { id: 'delegate', slug: 'delegate', title: 'Ask a specialist', icon: AtSign, detail: 'Choose a bot, then review its brief and access',
      unavailable: ctx.lead ? undefined : 'Choose a bot in this chat first.', keywords: 'delegate assign mention مساعدة تفويض', run: () => ctx.insert('@', true) },
    { id: 'summarize', slug: 'summarize', title: 'Summarize messages', icon: ClipboardList,
      detail: 'Choose the messages and model before requesting a summary', unavailable: chat, keywords: 'summary share ملخص تلخيص',
      run: () => ctx.onShare?.() },
    { id: 'search', slug: 'search', title: 'Find in chat', icon: Search, detail: 'Look for words in this conversation',
      unavailable: chat, keywords: 'search بحث', run: () => useUi.setState({ findOpen: true }) },
    { id: 'attach', slug: 'attach', title: 'Attach files', icon: Paperclip, detail: 'Choose local files for this message',
      unavailable: full, keywords: 'upload إرفاق ملف', run: ctx.attach },
    { id: 'capture', slug: 'capture', title: 'Capture context', icon: Scan, detail: 'Choose a window and review the capture before sharing',
      unavailable: full, keywords: 'screenshot لقطة', run: ctx.capture },
    { id: 'use-skill', slug: 'use', title: 'Use a skill', icon: BookOpen, detail: 'Choose an assigned skill with $ for this message',
      unavailable: !ctx.lead ? 'Choose a bot first.' : undefined, keywords: 'apply skill استخدم مهارة', run: () => ctx.insert('$', true) },
    { id: 'skills', slug: 'skills', title: 'Manage bot skills', icon: BookOpen, detail: 'Review which skills this bot can use',
      unavailable: !ctx.lead ? 'Choose a bot first.' : chat, keywords: 'مهارات', run: () => openDetails('skills', ctx.lead!.id) },
    { id: 'translate', slug: 'translate', title: 'Draft a translation request', icon: Languages,
      detail: 'Choose a language and add the text before sending', keywords: 'ترجمة عربي إنجليزي',
      children: [
        { id: 'translate-ar', title: 'Translate to Arabic', icon: Languages, detail: 'Insert an editable request in your draft',
          keywords: 'ترجمة العربية', run: () => ctx.insert('ترجم النص التالي إلى العربية مع الحفاظ على معناه وتنسيقه.\n\n') },
        { id: 'translate-en', title: 'Translate to English', icon: Languages, detail: 'Insert an editable request in your draft',
          keywords: 'ترجمة الإنجليزية', run: () => ctx.insert('Translate the following into English. Preserve the meaning and formatting.\n\n') },
        { id: 'translate-other', title: 'Another language', icon: Languages, detail: 'Type the language, then add the text',
          run: () => ctx.insert('Translate the following text into ') }
      ] },
    { id: 'rewrite', slug: 'rewrite', title: 'Draft a rewrite request', icon: PenLine, keywords: 'تحرير إعادة صياغة',
      detail: 'Insert instructions, then add the text to rewrite',
      run: () => ctx.insert('Rewrite the following in clear, concise language. Preserve the meaning, names and numbers.\n\n') }
  ]
}

function outputCommands(ctx: ComposerCommands): Command[] {
  return [
    { id: 'export', slug: 'export', title: 'Export messages', detail: 'Choose a format and review the text before saving', icon: FileDown,
      keywords: 'office save تصدير حفظ', unavailable: ctx.onShare ? undefined : 'Open a conversation first.',
      children: documentFormats.map(([format, name, icon]) => ({
        id: 'export:' + format, title: name, icon, badge: '.' + format, detail: 'Select messages and review before saving locally',
        unavailable: ctx.onShare ? undefined : 'Open a conversation first.', run: () => ctx.onShare?.(format)
      })) },
    { id: 'chart', slug: 'chart', title: 'Create a chart', detail: 'Choose a style, replace the example data and export',
      keywords: 'رسم بياني مخطط', icon: ChartColumn, children: chartStyles.map(({ value, icon, label }) => ({
        id: 'chart:' + value, title: label + ' chart', icon, keywords: value,
        detail: 'Edit data or paste a table, then preview the result', run: () => ctx.visual({ mode: 'chart', style: value })
      })) },
    { id: 'diagram', slug: 'diagram', title: 'Create a diagram', icon: Workflow, keywords: 'خطوات جدول زمني',
      detail: 'Edit the steps or milestones and preview the diagram', children: visualModes.flatMap(([mode, label, icon]) =>
        mode === 'chart' ? [] : [{ id: 'diagram:' + mode, title: label, icon,
          detail: 'Replace the example, then export as PNG, SVG, Word or PowerPoint', run: () => ctx.visual({ mode }) }]) }
  ]
}

// Trusted application modules contribute commands here. Dynamic resources supply
// rows in those modules, never executable code or a second set of permissions.
const modules: readonly CommandModule<ComposerCommands>[] = [chatCommands, outputCommands, navigationCommands]
export const composerCommands = (context: ComposerCommands) => commandIndex(context, modules)
