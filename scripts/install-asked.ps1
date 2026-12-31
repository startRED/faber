# For the install proof: goes through a dialog as a person does, with the keys and buttons of Windows itself.
#   -Installer <file> [-Program <folder>] [-Data <folder>] [-Wrong <folder>]   the first install, page by page; prints what each
#       page about a folder offered, and what was said to the folder in `-Wrong` for the data
#   -Pick <folder> -Owner <process>   answers the folder dialog of a running program
param([string]$Installer, [string]$Program, [string]$Data, [string]$Wrong, [string]$Pick, [int]$Owner)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Asked {
  delegate bool Each(IntPtr window, IntPtr more);
  [DllImport("user32")] static extern bool EnumWindows(Each each, IntPtr more);
  [DllImport("user32")] static extern bool EnumChildWindows(IntPtr window, Each each, IntPtr more);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder text, int size);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32")] public static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32")] public static extern IntPtr GetDlgItem(IntPtr window, int id);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr w, StringBuilder l);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr w, string l);
  [DllImport("user32")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
  static string ClassOf(IntPtr window) { StringBuilder text = new StringBuilder(100); GetClassNameW(window, text, 100); return text.ToString(); }
  public static string Text(IntPtr window) { StringBuilder text = new StringBuilder(2000); SendMessageW(window, 0x0D, (IntPtr)2000, text); return text.ToString(); }
  public static void Write(IntPtr window, string text) { SendMessageW(window, 0x0C, IntPtr.Zero, text); }
  public static void Press(IntPtr button) { PostMessageW(button, 0xF5, IntPtr.Zero, IntPtr.Zero); }
  public static void Untick(IntPtr box) { PostMessageW(box, 0xF1, IntPtr.Zero, IntPtr.Zero); }
  public static List<IntPtr> Dialogs(int owner) {
    List<IntPtr> all = new List<IntPtr>();
    EnumWindows((window, more) => { uint process; GetWindowThreadProcessId(window, out process);
      if (process == owner && IsWindowVisible(window) && ClassOf(window) == "#32770") all.Add(window); return true; }, IntPtr.Zero);
    return all;
  }
  public static List<IntPtr> Inside(IntPtr dialog, string kind) {
    List<IntPtr> all = new List<IntPtr>();
    EnumChildWindows(dialog, (child, more) => { if (IsWindowVisible(child) && ClassOf(child) == kind) all.Add(child); return true; }, IntPtr.Zero);
    return all;
  }
}
'@
function Until([string]$What, [scriptblock]$Check, [int]$Seconds = 60) {
  for ($i = 0; $i -lt $Seconds * 10; $i++) { $found = & $Check; if ($found) { return $found }; Start-Sleep -Milliseconds 100 }
  throw "$What did not come"
}
if ($Pick) {
  $dialog = Until 'The folder dialog' { [Asked]::Dialogs($Owner) | Select-Object -First 1 }
  $edit = Until 'Its field' { [Asked]::Inside($dialog, 'Edit') | Select-Object -Last 1 }
  Start-Sleep -Milliseconds 1500
  [Asked]::Write($edit, $Pick)
  [Asked]::Press([Asked]::GetDlgItem($dialog, 1))
  # The first press goes into the folder and the second chooses it, when it is one that is there.
  for ($i = 0; $i -lt 20 -and [Asked]::Dialogs($Owner).Contains($dialog); $i++) { Start-Sleep -Milliseconds 500; if ($i % 4 -eq 3) { [Asked]::Press([Asked]::GetDlgItem($dialog, 1)) } }
  exit
}
$install = Start-Process -FilePath $Installer -PassThru
$main = Until 'The first page' { [Asked]::Dialogs($install.Id) | Select-Object -First 1 }
$next = { [Asked]::GetDlgItem($main, 1) }
$field = { [Asked]::Inside($main, 'Edit') | Select-Object -First 1 }
$onward = { Until 'The button that goes on' { [Asked]::IsWindowEnabled((& $next)) } | Out-Null; [Asked]::Press((& $next)) }
& $onward
$first = Until 'The page of the program' $field
"program: $([Asked]::Text($first))"
if ($Program) { [Asked]::Write($first, $Program) }
& $onward
$second = Until 'The page of the data' { $now = & $field; if ($now -and $now -ne $first) { $now } }
"data: $([Asked]::Text($second))"
"page: $(([Asked]::Inside($main, 'Static') | ForEach-Object { [Asked]::Text($_) } | Where-Object { $_ }) -join ' / ')"
if ($Wrong) {
  [Asked]::Write($second, $Wrong)
  & $onward
  $told = Until 'What it says to a wrong folder' { [Asked]::Dialogs($install.Id) | Where-Object { $_ -ne $main } | Select-Object -First 1 }
  "refused: $(([Asked]::Inside($told, 'Static') | ForEach-Object { [Asked]::Text($_) } | Where-Object { $_ }) -join ' ')"
  [Asked]::Press(([Asked]::Inside($told, 'Button') | Select-Object -First 1))
  Until 'The page again' { -not ([Asked]::Dialogs($install.Id) | Where-Object { $_ -ne $main }) } | Out-Null
  if (-not $Data) { $Data = "$env:APPDATA\Faber" }
}
if ($Data) { [Asked]::Write((& $field), $Data) }
& $onward
# The last page has boxes: neither Faber nor a shortcut of its own.
$boxes = Until 'The last page' { $all = [Asked]::Inside($main, 'Button') | Where-Object { [Asked]::Text($_) -match 'Faber|shortcut' }; if (@($all).Count -ge 2) { $all } } 240
$boxes | ForEach-Object { [Asked]::Untick($_) }
Start-Sleep -Milliseconds 300
& $onward
if (-not $install.WaitForExit(60000)) { throw 'The installer did not end' }
