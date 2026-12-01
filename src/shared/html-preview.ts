/** User-opened, self-contained HTML outputs; never an arbitrary file or URL reader. */
export const MAX_HTML_PREVIEW_BYTES = 1024 * 1024
export const HTML_PREVIEW_CHANNELS = ['preview:html-open', 'preview:html-close'] as const
export interface HtmlPreviewInvoke {
  'preview:html-open': { req: { html: string }; res: { url: string } }
  'preview:html-close': { req: { url: string }; res: void }
}
