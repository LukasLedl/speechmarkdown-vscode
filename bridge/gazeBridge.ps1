# Gaze bridge: reads gaze points of a Tobii eye tracker via the Tobii Stream Engine and prints them line by line.
#
# Started in the background by the extension (src/eyeTracking/gazeBridge.ts). The installed
# tobii_stream_engine.dll is 32 bit, so this script runs in the 32-bit Windows PowerShell.
# No gaze data is stored: every point goes straight to the extension and is only evaluated there for
# dwell selection. The Tobii terms allow interactive use, but no storing.
#
# Output (one line per event):
#   R <device>         tracker connected, gaze points follow
#   G <x> <y> <v> <l> <r>  gaze point: x/y normalized (0..1 = screen edge), v = 1 valid / 0 invalid,
#                          l/r = left/right eye detected (1) or not (0), e.g. left eye closed: 0 1
#   E <message>        error, then the script ends
# The script also ends as soon as the extension closes standard input.
param([string]$DllDir = '')

if ([IntPtr]::Size -ne 4) { [Console]::Out.WriteLine('E 32-bit PowerShell required'); exit 1 }

# Find the DLL: given folder or the usual install locations of the Tobii software
$candidates = @($DllDir,
  'C:\Program Files (x86)\Tobii\Tobii EyeX',
  'C:\Program Files (x86)\Tobii\Tobii EyeX Config',
  'C:\Program Files (x86)\Tobii\Troubleshooter') | Where-Object { $_ -and (Test-Path (Join-Path $_ 'tobii_stream_engine.dll')) }
if (-not $candidates) { [Console]::Out.WriteLine('E tobii_stream_engine.dll not found'); exit 1 }
$dir = @($candidates)[0]

Add-Type -TypeDefinition @'
using System;
using System.Globalization;
using System.Threading;
using System.Runtime.InteropServices;

public static class GazeBridge {
  [DllImport("kernel32", CharSet = CharSet.Unicode)] public static extern bool SetDllDirectory(string p);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] public static extern IntPtr LoadLibrary(string p);

  [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate void UrlReceiver(IntPtr url, IntPtr user);
  [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate void GazeCallback(IntPtr gazePoint, IntPtr user);
  const string L = "tobii_stream_engine.dll";
  [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern int tobii_api_create(out IntPtr api, IntPtr alloc, IntPtr log);
  [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern int tobii_enumerate_local_device_urls(IntPtr api, UrlReceiver r, IntPtr user);
  [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern int tobii_device_create(IntPtr api, [MarshalAs(UnmanagedType.LPStr)] string url, out IntPtr device);
  [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern int tobii_gaze_point_subscribe(IntPtr device, GazeCallback cb, IntPtr user);
  [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern int tobii_gaze_origin_subscribe(IntPtr device, GazeCallback cb, IntPtr user);
  [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern int tobii_wait_for_callbacks(IntPtr engine, int count, IntPtr[] devices);
  [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern int tobii_device_process_callbacks(IntPtr device);
  [DllImport(L, CallingConvention = CallingConvention.Cdecl)] static extern int tobii_device_reconnect(IntPtr device);

  static string url;
  static UrlReceiver urlCb = (u, user) => { if (url == null) url = Marshal.PtrToStringAnsi(u); };

  // tobii_gaze_point_t: int64 timestamp_us, int validity, float x, float y
  // Which eyes the tracker currently sees (from tobii_gaze_origin_t: int64 ts, int left_validity, float[3], int right_validity, float[3])
  static volatile int leftEye = 1, rightEye = 1;
  static GazeCallback originCb = (p, user) => {
    leftEye = Marshal.ReadInt32(p, 8) == 1 ? 1 : 0;
    rightEye = Marshal.ReadInt32(p, 24) == 1 ? 1 : 0;
  };

  static GazeCallback gazeCb = (p, user) => {
    int v = Marshal.ReadInt32(p, 8) == 1 ? 1 : 0;
    float x = BitConverter.ToSingle(BitConverter.GetBytes(Marshal.ReadInt32(p, 12)), 0);
    float y = BitConverter.ToSingle(BitConverter.GetBytes(Marshal.ReadInt32(p, 16)), 0);
    Console.Out.WriteLine(String.Format(CultureInfo.InvariantCulture, "G {0:0.0000} {1:0.0000} {2} {3} {4}", x, y, v, leftEye, rightEye));
  };

  public static void Run() {
    // Stop as soon as the extension closes the input (e.g. VS Code quits)
    Thread watch = new Thread(() => { while (Console.In.ReadLine() != null) { } Environment.Exit(0); });
    watch.IsBackground = true;
    watch.Start();

    IntPtr api, dev;
    int e = tobii_api_create(out api, IntPtr.Zero, IntPtr.Zero);
    if (e != 0) { Console.Out.WriteLine("E tobii_api_create " + e); return; }
    tobii_enumerate_local_device_urls(api, urlCb, IntPtr.Zero);
    if (url == null) { Console.Out.WriteLine("E no eye tracker found"); return; }
    e = tobii_device_create(api, url, out dev);
    if (e != 0) { Console.Out.WriteLine("E tobii_device_create " + e); return; }
    // Subscribe to the single eyes first (optional: without them there is just no secondary function by winking)
    tobii_gaze_origin_subscribe(dev, originCb, IntPtr.Zero);
    e = tobii_gaze_point_subscribe(dev, gazeCb, IntPtr.Zero);
    if (e != 0) { Console.Out.WriteLine("E tobii_gaze_point_subscribe " + e); return; }
    Console.Out.WriteLine("R " + url);

    IntPtr[] devs = new IntPtr[] { dev };
    int failures = 0;
    while (true) {
      e = tobii_wait_for_callbacks(IntPtr.Zero, 1, devs);
      // 6 = timeout (not an error, just no data right now)
      if (e == 0) { e = tobii_device_process_callbacks(dev); }
      if (e == 0 || e == 6) { failures = 0; continue; }

      // Connection lost (e.g. sleep mode, USB unplugged): try to reconnect for a few seconds.
      // If that fails, exit; the extension then restarts the bridge with a fresh connection.
      if (++failures > 10) { Console.Out.WriteLine("E connection to the eye tracker lost (" + e + ")"); Environment.Exit(2); }
      Thread.Sleep(500);
      tobii_device_reconnect(dev);
    }
  }
}
'@

[GazeBridge]::SetDllDirectory($dir) | Out-Null
if ([GazeBridge]::LoadLibrary((Join-Path $dir 'tobii_stream_engine.dll')) -eq [IntPtr]::Zero) { [Console]::Out.WriteLine('E tobii_stream_engine.dll could not be loaded'); exit 1 }
[GazeBridge]::Run()
