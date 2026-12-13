// Read only the default capture endpoint's mute flag. No stream, device name or audio.
// Unused COM slots preserve SDK method order. COM interop throws on HRESULT failure.
export const MICROPHONE_MUTE_QUERY = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class DefaultMicrophone {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  class MMDeviceEnumerator {}

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    void SkipEnumAudioEndpoints();
    void GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
  }

  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    void Activate(ref Guid iid, uint context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object endpoint);
  }

  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    void SkipRegister(); void SkipUnregister(); void SkipChannelCount();
    void SkipSetMaster(); void SkipSetMasterScalar(); void SkipGetMaster(); void SkipGetMasterScalar();
    void SkipSetChannel(); void SkipSetChannelScalar(); void SkipGetChannel(); void SkipGetChannelScalar();
    void SkipSetMute();
    void GetMute([MarshalAs(UnmanagedType.Bool)] out bool muted);
  }

  public static bool IsMuted() {
    const int eCapture = 1, eConsole = 0;
    const uint CLSCTX_ALL = 23;
    var devices = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    IMMDevice device;
    devices.GetDefaultAudioEndpoint(eCapture, eConsole, out device);
    Guid iid = typeof(IAudioEndpointVolume).GUID;
    object endpoint;
    device.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out endpoint);
    bool muted;
    ((IAudioEndpointVolume)endpoint).GetMute(out muted);
    return muted;
  }
}
'@
[Console]::Out.Write((ConvertTo-Json -InputObject ([DefaultMicrophone]::IsMuted())))
`
