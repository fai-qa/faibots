/** Describes the requested Playwright action. Permission checks still use the full connector identity. */
export function browserActionSummary(name: string, input: unknown): string | undefined {
  const args = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const element = typeof args.element === 'string' && args.element.trim()
    ? '“' + args.element.trim().slice(0, 120) + '”' : 'the selected element'
  switch (name) {
    case 'browser_navigate': {
      // Keep private query parameters, fragments, and URL credentials out of the compact card.
      const url = typeof args.url === 'string' ? URL.parse(args.url) : null
      return url && ['https:', 'http:'].includes(url.protocol) ? 'Open a page on ' + url.origin : 'Open the requested browser address'
    }
    case 'browser_navigate_back': return 'Return to the previous page'
    case 'browser_click': return 'Click ' + element
    case 'browser_type': return (args.submit === true ? 'Type and submit text in ' : 'Type text in ') + element
    case 'browser_fill_form': return 'Fill the requested form fields'
    case 'browser_select_option': return 'Change the selection in ' + element
    case 'browser_press_key': return typeof args.key === 'string' ? 'Press ' + args.key.slice(0, 32) + ' in the browser' : 'Send a browser keystroke'
    case 'browser_snapshot': return 'Read the current page structure and text'
    case 'browser_take_screenshot': return 'Capture an image of the current page'
    case 'browser_file_upload': return 'Upload the selected files to the page'
    default: return undefined
  }
}
