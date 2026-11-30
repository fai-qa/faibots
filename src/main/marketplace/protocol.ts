import type { App } from 'electron'
import type { MarketplaceHandoff } from './service'

/** All operating-system entrypoints feed the same strict parser and bounded queue. */
export function installMarketplaceProtocol(
  app: Pick<App, 'on' | 'isPackaged' | 'setAsDefaultProtocolClient'>,
  handoff: Pick<MarketplaceHandoff, 'acceptArgv' | 'acceptUrl'>,
  options: { argv: readonly string[]; smoke: boolean; customProfile: boolean; focus: () => void }
): void {
  app.on('open-url', (event, url) => { event.preventDefault(); handoff.acceptUrl(url) })
  app.on('second-instance', (_event, argv) => { handoff.acceptArgv(argv); options.focus() })
  handoff.acceptArgv(options.argv)
  // On Windows, the first normal packaged launch registers the scheme (NSIS runs the app
  // after setup). Development and disposable profiles never claim the user's association.
  if (app.isPackaged && !options.smoke && !options.customProfile) app.setAsDefaultProtocolClient('faibots')
}
