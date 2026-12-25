# For the package proofs: names every console window that shows up while it runs, one a line, until a line comes in.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class Consoles {
  delegate bool Each(IntPtr window, IntPtr more);
  [DllImport("user32")] static extern bool EnumWindows(Each each, IntPtr more);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder text, int size);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr window, StringBuilder text, int size);
  static readonly HashSet<IntPtr> known = new HashSet<IntPtr>();
  static void Look(bool tell) {
    EnumWindows((window, more) => {
      if (!IsWindowVisible(window) || known.Contains(window)) return true;
      StringBuilder kind = new StringBuilder(100); GetClassNameW(window, kind, 100);
      // The old console and Windows Terminal.
      if (kind.ToString() != "ConsoleWindowClass" && kind.ToString() != "CASCADIA_HOSTING_WINDOW_CLASS") return true;
      known.Add(window);
      if (!tell) return true;
      uint pid; GetWindowThreadProcessId(window, out pid);
      StringBuilder title = new StringBuilder(200); GetWindowTextW(window, title, 200);
      Console.Out.WriteLine(kind + " " + pid + " " + title); return true;
    }, IntPtr.Zero);
  }
  public static void Run() {
    Look(false);
    Console.Out.WriteLine("ready");
    bool stop = false;
    Thread waiting = new Thread(() => { Console.In.ReadLine(); stop = true; }); waiting.IsBackground = true; waiting.Start();
    while (!Volatile.Read(ref stop)) { Look(true); Thread.Sleep(1); }
    Look(true);
  }
}
'@
[Consoles]::Run()
