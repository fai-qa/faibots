/** Release links are owned by the desktop app. Network responses never decide where the user is sent. */
export const OFFICIAL_RELEASE_PAGE = 'https://github.com/fai-qa/faibots/releases/latest'

export type UpdateCheck =
  | { status: 'current' | 'available' | 'ahead'; installedVersion: string; latestVersion: string; installedPrerelease: boolean }
  | { status: 'unavailable'; reason: 'network' | 'rate-limit' | 'no-release' | 'release-data' | 'installed-version' | 'browser-preview' | 'service' }
