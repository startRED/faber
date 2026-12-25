# For the install proof: quits a real Faber 2.0 as a person does, by "Quit" in the menu of its tray icon, and opens another
# program right after. 2.0 gives its mutex back before it saves, and `-Freeze` stops it in that very moment.
param([int]$Process, [string]$Quit, [int]$Wait = 0, [string]$Then = '', [switch]$Asked, [switch]$Freeze, [switch]$Resume)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class Tray {
  delegate bool Each(IntPtr window, IntPtr more);
  [DllImport("user32")] static extern bool EnumWindows(Each each, IntPtr more);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder text, int size);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern IntPtr OpenMutexW(uint access, bool inherit, string name);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("ntdll")] static extern int NtSuspendProcess(IntPtr process);
  [DllImport("ntdll")] static extern int NtResumeProcess(IntPtr process);
  static IntPtr Find(uint process, string kind, bool visible) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((window, more) => {
      uint of; GetWindowThreadProcessId(window, out of);
      if (of != process || (visible && !IsWindowVisible(window))) return true;
      StringBuilder text = new StringBuilder(100); GetClassNameW(window, text, 100);
      if (text.ToString() != kind) return true;
      found = window; return false;
    }, IntPtr.Zero);
    return found;
  }
  // The icon's own message (tray-icon: 6002 with the right button up) opens the menu; up and Enter press its last item, Quit.
  public static void Quit(uint process) {
    IntPtr icon = Find(process, "tray_icon_app", false);
    if (icon == IntPtr.Zero) throw new Exception("no tray icon");
    PostMessageW(icon, 6002, IntPtr.Zero, (IntPtr)0x205);
    for (int i = 0; i < 200; i++) {
      IntPtr menu = Find(process, "#32768", true);
      if (menu != IntPtr.Zero) { PostMessageW(menu, 0x100, (IntPtr)0x26, IntPtr.Zero); PostMessageW(menu, 0x100, (IntPtr)0x0D, IntPtr.Zero); return; }
      Thread.Sleep(20);
    }
    throw new Exception("no tray menu");
  }
  public static bool Open() { IntPtr mutex = OpenMutexW(0x100000, false, "io.github.startred.faber-sim"); if (mutex == IntPtr.Zero) return false; CloseHandle(mutex); return true; }
  public static void Freeze(IntPtr process) { NtSuspendProcess(process); }
  public static void Thaw(IntPtr process) { NtResumeProcess(process); }
}
'@
$it = Get-Process -Id $Process
$handle = $it.Handle
if ($Resume) { [Tray]::Thaw($handle); return }
[Tray]::Quit($Process)
if ($Asked) {
  # A reply is running, so 2.0 asks first.
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $element = [Windows.Automation.AutomationElement]
  $named = New-Object Windows.Automation.PropertyCondition($element::NameProperty, $Quit)
  $mine = New-Object Windows.Automation.PropertyCondition($element::ProcessIdProperty, $Process)
  $until = (Get-Date).AddSeconds(20)
  do {
    Start-Sleep -Milliseconds 100
    $button = $element::RootElement.FindFirst('Descendants', (New-Object Windows.Automation.AndCondition($named, $mine)))
  } while (-not $button -and (Get-Date) -lt $until)
  if (-not $button) { throw 'no question' }
  $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
$watch = [Diagnostics.Stopwatch]::StartNew()
while ([Tray]::Open() -and $watch.ElapsedMilliseconds -lt 60000) { }
$free = $watch.ElapsedMilliseconds
$alive = -not $it.HasExited
if ($Freeze) { [Tray]::Freeze($handle) }
if ($Wait) { Start-Sleep -Milliseconds $Wait }
if ($Then) { [void](Start-Process -FilePath $Then) }
$ended = $null
if (-not $Freeze) { [void]$it.WaitForExit(90000); $ended = $watch.ElapsedMilliseconds }
ConvertTo-Json -Compress @{ placeFreeMs = $free; aliveThen = $alive; endedMs = $ended }
