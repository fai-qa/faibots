# Interrogate the one supplied test HWND. The desktop, other windows and the physical pointer stay private.
param(
  [Parameter(Mandatory)][long]$WindowHandle,
  [Parameter(Mandatory)][double]$ViewportWidth,
  [Parameter(Mandatory)][double]$DragX,
  [Parameter(Mandatory)][double]$MaximizeX,
  [Parameter(Mandatory)][string]$Screenshot,
  [switch]$DoubleClick
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FaiWindowTest {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr w, out Rect bounds);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr w, IntPtr target, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr w, out Rect bounds);
  [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr w, ref Point point);
  [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr w, uint msg, IntPtr param, IntPtr packed);

  public static long Probe(IntPtr w, double x, double viewport, bool doubleClick) {
    Rect bounds;
    if (!GetClientRect(w, out bounds)) throw new Exception("Unavailable test window.");
    double scale = (bounds.right - bounds.left) / viewport;
    var point = new Point { x = (int)Math.Round(x * scale), y = (int)Math.Round(14 * scale) };
    if (!ClientToScreen(w, ref point)) throw new Exception("Unavailable test screen point.");
    IntPtr packed = (IntPtr)((point.y << 16) | (point.x & 65535));
    long hit = SendMessage(w, 0x84, IntPtr.Zero, packed).ToInt64();
    if (doubleClick && hit == 2) SendMessage(w, 0xA3, (IntPtr)hit, packed);
    return hit;
  }
}
'@
$handle = [IntPtr]$WindowHandle
[void][FaiWindowTest]::SetThreadDpiAwarenessContext([IntPtr](-4))
$rect = New-Object 'FaiWindowTest+Rect'
if (!([FaiWindowTest]::GetWindowRect($handle, [ref]$rect))) { throw 'Cannot measure test window.' }
$bitmap = New-Object System.Drawing.Bitmap(($rect.right-$rect.left), ($rect.bottom-$rect.top))
try {
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $dc = $graphics.GetHdc()
    try { if (!([FaiWindowTest]::PrintWindow($handle, $dc, 2))) { throw 'Native window capture failed.' } }
    finally { $graphics.ReleaseHdc($dc) }
  } finally { $graphics.Dispose() }
  $bitmap.Save($Screenshot, [System.Drawing.Imaging.ImageFormat]::Png)
} finally { $bitmap.Dispose() }
$maximize = [FaiWindowTest]::Probe($handle, $MaximizeX, $ViewportWidth, $false)
$caption = [FaiWindowTest]::Probe($handle, $DragX, $ViewportWidth, $DoubleClick.IsPresent)
@{ caption=$caption; maximize=$maximize } | ConvertTo-Json -Compress
