# Interrogate the one supplied test HWND. The desktop, other windows and the physical pointer stay private.
param(
  [Parameter(Mandatory)][long]$WindowHandle,
  [Parameter(Mandatory)][uint32]$OwnerProcessId,
  [Parameter(Mandatory)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$clock = [Diagnostics.Stopwatch]::StartNew()
function Write-Stage([string]$Stage) {
  [Console]::Error.WriteLine("[titlebar +$($clock.ElapsedMilliseconds)ms] $Stage")
}
Write-Stage 'loading Win32 interop'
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
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr w, out uint owner);
  [DllImport("user32.dll", SetLastError=true)] private static extern IntPtr SendMessageTimeout(
    IntPtr w, uint msg, IntPtr param, IntPtr packed, uint flags, uint timeout, out IntPtr result);

  private static long Send(IntPtr w, uint msg, IntPtr param, IntPtr packed) {
    IntPtr result;
    // SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT. A zero message result can itself be valid.
    if (SendMessageTimeout(w, msg, param, packed, 0x22, 3000, out result) == IntPtr.Zero)
      throw new Exception("Window message 0x" + msg.ToString("X") + " timed out or failed. Win32 error " + Marshal.GetLastWin32Error());
    return result.ToInt64();
  }

  public static long Probe(IntPtr w, double x, double viewport, bool doubleClick) {
    Rect bounds;
    if (!GetClientRect(w, out bounds)) throw new Exception("Unavailable test window.");
    double scale = (bounds.right - bounds.left) / viewport;
    var point = new Point { x = (int)Math.Round(x * scale), y = (int)Math.Round(14 * scale) };
    if (!ClientToScreen(w, ref point)) throw new Exception("Unavailable test screen point.");
    IntPtr packed = (IntPtr)((point.y << 16) | (point.x & 65535));
    long hit = Send(w, 0x84, IntPtr.Zero, packed);
    if (doubleClick && hit == 2) Send(w, 0xA3, (IntPtr)hit, packed);
    return hit;
  }
}
'@
$handle = [IntPtr]$WindowHandle
[void][FaiWindowTest]::SetThreadDpiAwarenessContext([IntPtr](-4))
function Save-TestWindow([string]$Screenshot) {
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
}

# One compilation for both themes. stdout carries only the two JSON replies.
foreach ($theme in 'light','dark') {
  Write-Stage "waiting for $theme layout"
  $request = [Console]::ReadLine() | ConvertFrom-Json
  if ($request.theme -ne $theme -or $request.viewport -le 0) { throw "Missing $theme layout." }
  [uint32]$owner = 0
  if (![FaiWindowTest]::GetWindowThreadProcessId($handle, [ref]$owner) -or $owner -ne $OwnerProcessId) {
    throw 'Test window owner changed.'
  }
  Write-Stage "capturing $theme window"
  Save-TestWindow (Join-Path $OutputDirectory "titlebar-$theme.png")
  Write-Stage "checking $theme hit targets"
  $maximize = [FaiWindowTest]::Probe($handle, $request.max, $request.viewport, $false)
  $caption = [FaiWindowTest]::Probe($handle, $request.drag, $request.viewport, ($theme -eq 'dark'))
  [Console]::WriteLine((@{ caption=$caption; maximize=$maximize } | ConvertTo-Json -Compress))
}
Write-Stage 'finished'
