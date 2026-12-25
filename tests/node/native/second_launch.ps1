# Another program, as Windows sees it: it does what the public Faber 2.0.0 does when it starts (the single-instance plugin it
# was built with), and what any other program may do to the hidden window. One order a line on its input, one answer a line.
param([string]$Id)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Second {
  [StructLayout(LayoutKind.Sequential)] public struct Copied { public IntPtr Kind; public int Size; public IntPtr Data; }
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateMutexW(IntPtr security, bool owned, string name);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowW(string kind, string title);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32", SetLastError = true)] static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr w, ref Copied l, uint flags, uint ms, IntPtr result);
  [DllImport("user32")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32")] static extern bool PostThreadMessageW(uint thread, uint message, IntPtr w, IntPtr l);
  static IntPtr mine;
  static IntPtr Find(string id) { return FindWindowW(id + "-sic", id + "-siw"); }
  // 2.0's start: "first" when nobody has the place, "handed <pid>" when it ended for the open Faber, and "opens beside it" for
  // the case that loses messages: a mutex and no window.
  public static string Launch(string id, string arguments) {
    IntPtr mutex = CreateMutexW(IntPtr.Zero, true, id + "-sim");
    int error = Marshal.GetLastWin32Error();
    try {
      if (error != 183) return mutex == IntPtr.Zero ? "opens beside it" : "first";
      IntPtr window = Find(id);
      if (window == IntPtr.Zero) return "opens beside it";
      uint pid; GetWindowThreadProcessId(window, out pid);
      return Send(id, 1543, Encoding.UTF8.GetBytes("C:\\\0faber.exe" + (arguments == "" ? "" : "\0" + arguments.Replace(' ', '\0')))) ? "handed " + pid : "no answer";
    } finally { if (mutex != IntPtr.Zero) CloseHandle(mutex); }
  }
  public static bool Send(string id, int kind, byte[] bytes) {
    IntPtr data = Marshal.AllocHGlobal(Math.Max(bytes.Length, 1));
    try {
      Marshal.Copy(bytes, 0, data, bytes.Length);
      Copied copied = new Copied { Kind = (IntPtr)kind, Size = bytes.Length, Data = data };
      return SendMessageTimeoutW(Find(id), 0x4A, IntPtr.Zero, ref copied, 0, 10000, IntPtr.Zero) != IntPtr.Zero;
    } finally { Marshal.FreeHGlobal(data); }
  }
  public static bool Disturb(string id) {
    IntPtr window = Find(id); uint pid; uint thread = GetWindowThreadProcessId(window, out pid);
    return PostMessageW(window, 0x10, IntPtr.Zero, IntPtr.Zero) & PostMessageW(window, 0x112, (IntPtr)0xF060, IntPtr.Zero) & PostThreadMessageW(thread, 0x12, IntPtr.Zero, IntPtr.Zero);
  }
  public static bool Take(string id) { mine = CreateMutexW(IntPtr.Zero, true, id + "-sim"); return Marshal.GetLastWin32Error() == 0; }
  static IntPtr folder;
  [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr security, uint how, uint flags, IntPtr template);
  // The data folder as 2.0 keeps it from its start to the end of its process: read, and shared for reading and writing.
  public static bool Hold(string path) { folder = CreateFileW(path, 0x80000000, 3, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero); return folder != (IntPtr)(-1); }
  public static bool Release() { return CloseHandle(folder); }
  public static bool Rename(string id) { IntPtr text = Marshal.StringToHGlobalUni("other"); SendMessageW(Find(id), 0x0C, IntPtr.Zero, text); Marshal.FreeHGlobal(text); return Find(id) != IntPtr.Zero; }
  [DllImport("user32")] static extern IntPtr SendMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32")] static extern IntPtr SetWindowLongPtrW(IntPtr window, int index, IntPtr value);
  // What a window keeps for its program, changed by another one: true when Windows let it.
  public static bool Poke(string id) { IntPtr window = Find(id); SetWindowLongPtrW(window, -21, (IntPtr)0x1234); return SetWindowLongPtrW(window, -21, (IntPtr)0x1234) == (IntPtr)0x1234; }
  public static bool Leave() { return CloseHandle(mine); }
}
'@
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $order, $rest = $line -split ' ', 2
  $answer = switch ($order) {
    'launch' { [Second]::Launch($Id, "$rest") }
    'send' { $kind, $size = $rest -split ' '; [Second]::Send($Id, [int]$kind, (New-Object byte[] ([int]$size))) }
    'disturb' { [Second]::Disturb($Id) }
    'take' { [Second]::Take($Id) }
    'leave' { [Second]::Leave() }
    'poke' { [Second]::Poke($Id) }
    'rename' { [Second]::Rename($Id) }
    'hold' { [Second]::Hold($rest) }
    'release' { [Second]::Release() }
  }
  [Console]::Out.WriteLine("$answer")
}
