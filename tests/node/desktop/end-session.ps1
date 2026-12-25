# The end of the Windows session, for the windows of one process only: what Windows sends each of them, the question and then
# the end, or the same two as an installer that needs the files sends them. Prints how long the program held the answer.
param([int]$Process, [switch]$Installer)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class Session {
  delegate bool Each(IntPtr window, IntPtr l);
  [DllImport("user32")] static extern bool EnumWindows(Each each, IntPtr l);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32", SetLastError = true)] static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  public static string End(int process, bool installer) {
    var windows = new List<IntPtr>();
    EnumWindows((window, l) => { uint pid; GetWindowThreadProcessId(window, out pid); if (pid == process) windows.Add(window); return true; }, IntPtr.Zero);
    IntPtr why = installer ? (IntPtr)1 : IntPtr.Zero, answer;
    foreach (var window in windows) {
      if (SendMessageTimeoutW(window, 0x11, IntPtr.Zero, why, 0, 5000, out answer) != IntPtr.Zero && answer == IntPtr.Zero) return "refused";
    }
    var clock = System.Diagnostics.Stopwatch.StartNew();
    foreach (var window in windows) SendMessageTimeoutW(window, 0x16, (IntPtr)1, why, 0, 5000, out answer);
    return windows.Count + " windows " + clock.ElapsedMilliseconds + " ms";
  }
}
'@
[Session]::End($Process, $Installer)
