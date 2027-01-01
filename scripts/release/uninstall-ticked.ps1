# For the install proof: uninstalls as a person who ticks "Delete the application data", the one thing no switch asks for.
# The uninstaller goes on from a copy of itself, so its window is found by the box in it.
param([string]$Uninstaller, [string]$Box = 'Delete the application data')
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Ticked {
  delegate bool Each(IntPtr window, IntPtr more);
  [DllImport("user32")] static extern bool EnumWindows(Each each, IntPtr more);
  [DllImport("user32")] static extern bool EnumChildWindows(IntPtr window, Each each, IntPtr more);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetWindowTextW(IntPtr window, StringBuilder text, int size);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder text, int size);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32")] public static extern bool IsWindow(IntPtr window);
  [DllImport("user32")] static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32")] static extern IntPtr GetDlgItem(IntPtr window, int id);
  [DllImport("user32")] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
  public static IntPtr Window, Box;
  // What stands on the screen instead: the titles and words of every visible dialog.
  public static string Seen() {
    StringBuilder all = new StringBuilder();
    EnumWindows((window, more) => {
      StringBuilder text = new StringBuilder(300); GetClassNameW(window, text, 300);
      if (!IsWindowVisible(window) || text.ToString() != "#32770") return true;
      GetWindowTextW(window, text, 300); all.Append("[" + text + "]");
      EnumChildWindows(window, (child, none) => { GetWindowTextW(child, text, 300); if (text.Length > 0) all.Append(" " + text + ";"); return true; }, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
    return all.ToString();
  }
  public static bool Find(string words) {
    EnumWindows((window, more) => {
      if (!IsWindowVisible(window)) return true;
      EnumChildWindows(window, (child, none) => {
        StringBuilder text = new StringBuilder(200); GetWindowTextW(child, text, 200);
        if (text.ToString() == words) { Window = window; Box = child; }
        return Box == IntPtr.Zero;
      }, IntPtr.Zero);
      return Box == IntPtr.Zero;
    }, IntPtr.Zero);
    return Box != IntPtr.Zero;
  }
  public static bool Tick() { SendMessageW(Box, 0xF1, (IntPtr)1, IntPtr.Zero); return SendMessageW(Box, 0xF0, IntPtr.Zero, IntPtr.Zero) == (IntPtr)1; }
  // 1 is the button that goes on: "Uninstall", and "Close" once it is done.
  public static void Next() { IntPtr button = GetDlgItem(Window, 1); if (button != IntPtr.Zero && IsWindowEnabled(button)) PostMessageW(button, 0xF5, IntPtr.Zero, IntPtr.Zero); }
}
'@
Start-Process -FilePath $Uninstaller
for ($i = 0; -not [Ticked]::Find($Box); $i++) { if ($i -ge 300) { throw "The uninstaller did not ask; on the screen: $([Ticked]::Seen())" }; Start-Sleep -Milliseconds 100 }
if (-not [Ticked]::Tick()) { throw 'The box did not take the tick' }
[Ticked]::Next()
for ($i = 0; [Ticked]::IsWindow([Ticked]::Window); $i++) {
  if ($i -ge 600) { throw 'The uninstaller did not end' }
  Start-Sleep -Milliseconds 200
  # Its last page keeps "Close" off until the files are gone.
  if (-not [Ticked]::IsWindow([Ticked]::Box) -or -not (Test-Path -LiteralPath $Uninstaller)) { [Ticked]::Next() }
}
