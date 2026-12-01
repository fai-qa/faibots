export interface CapturePreview { token: string; name: string; image: string; width: number; height: number; expiresAt?: number }
export interface CaptureRegion { x: number; y: number; width: number; height: number }
export interface CaptureInvoke {
  'capture:previews': { req: void; res: CapturePreview[] }
  'capture:select': { req: { token: string }; res: CapturePreview }
  'capture:save': { req: { token: string; region?: CaptureRegion }; res: { path: string } }
  'capture:discard': { req: void; res: void }
}
export const CAPTURE_CHANNELS = ['capture:previews', 'capture:select', 'capture:save', 'capture:discard'] as const
