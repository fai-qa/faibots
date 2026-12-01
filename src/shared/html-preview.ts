/** User-opened, self-contained HTML outputs; never an arbitrary file or URL reader. */
/** Immutable local file bytes with host-provided provenance. */
export interface HtmlArtifactSource {
  name: string
  sourcePath: string
  html: string
  sourceSha256: string
}
export interface HtmlArtifact extends HtmlArtifactSource {
  sha256: string
  capturedAt: number
  redacted: boolean
}

export const MAX_HTML_PREVIEW_BYTES = 1024 * 1024
export const HTML_PREVIEW_CHANNELS = ['preview:html-open', 'preview:html-close'] as const
export interface HtmlPreviewInvoke {
  'preview:html-open': { req: { html: string }; res: { url: string } }
  'preview:html-close': { req: { url: string }; res: void }
}
