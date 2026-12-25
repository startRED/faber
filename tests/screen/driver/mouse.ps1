# What Windows makes of the mouse over one process's window. The DevTools mouse goes around Windows, so it never meets the title
# bar, the window's edges or the system menu. One command a line, in the page's own pixels; one answer a line.
#   hit X Y ...          what Windows takes each point for (1 the page, 2 the title bar), and moves no mouse
#   middle X Y           Windows' notice to the window of a press of the middle button there, with no mouse
#   move|left|right|double X Y, drag X Y X2 Y2   the real mouse of this PC: only for a machine nobody uses
#   escape, menu         the real keys
#   type WORDS           small letters and spaces, by the real keyboard
#   window               left top width height, 1 when it is maximized, 1 when a system menu is open
param([int]$Process)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class Mouse {
  delegate bool Each(IntPtr window, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct Press { public int X, Y; public uint Data, Flags, Time; public IntPtr Extra; }
  [StructLayout(LayoutKind.Sequential)] struct Input { public int Type; public Press Mouse; }
  [DllImport("user32")] static extern bool EnumWindows(Each each, IntPtr l);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr window, StringBuilder name, int most);
  [DllImport("user32")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32")] static extern bool IsZoomed(IntPtr window);
  [DllImport("user32")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32")] static extern bool ClientToScreen(IntPtr window, ref Point point);
  [DllImport("user32")] static extern uint GetDpiForWindow(IntPtr window);
  [DllImport("user32")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32")] static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
  [DllImport("user32", SetLastError = true)] static extern uint SendInput(uint count, Input[] inputs, int size);
  [DllImport("user32")] static extern void keybd_event(byte key, byte scan, uint flags, IntPtr extra);
  [DllImport("user32")] static extern IntPtr SendMessageTimeoutW(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32")] static extern bool PostMessageW(IntPtr window, uint message, IntPtr w, IntPtr l);
  static IntPtr own;
  public static void Find(int process) {
    SetProcessDpiAwarenessContext((IntPtr)(-4));
    long most = 0;
    EnumWindows((window, l) => {
      uint pid; GetWindowThreadProcessId(window, out pid);
      Rect r;
      if (pid != process || !IsWindowVisible(window) || Named(window) != "Chrome_WidgetWin_1" || !GetWindowRect(window, out r)) return true;
      long size = (long)(r.R - r.L) * (r.B - r.T);
      if (size > most) { most = size; own = window; }
      return true;
    }, IntPtr.Zero);
    if (own == IntPtr.Zero) throw new Exception("that process shows no window");
  }
  static string Named(IntPtr window) { var name = new StringBuilder(99); GetClassNameW(window, name, 99); return name.ToString(); }
  static Point At(string x, string y) { var at = Inside(x, y); ClientToScreen(own, ref at); return at; }
  static Point Inside(string x, string y) {
    double scale = GetDpiForWindow(own) / 96.0;
    var at = new Point { X = (int)Math.Round(double.Parse(x, System.Globalization.CultureInfo.InvariantCulture) * scale), Y = (int)Math.Round(double.Parse(y, System.Globalization.CultureInfo.InvariantCulture) * scale) };
    return at;
  }
  static IntPtr Pack(Point at) { return (IntPtr)(((at.Y & 0xffff) << 16) | (at.X & 0xffff)); }
  static void Button(uint flags) {
    var inputs = new[] { new Input { Type = 0, Mouse = new Press { Flags = flags } } };
    if (SendInput(1, inputs, Marshal.SizeOf(typeof(Input))) != 1) throw new Exception("Windows took no input: " + Marshal.GetLastWin32Error());
  }
  static bool raised;
  /** A program that starts may open behind another, and a press there would be that one's: the window is kept above all first. */
  static void Move(Point at) {
    if (!raised) { SetWindowPos(own, (IntPtr)(-1), 0, 0, 0, 0, 0x13); raised = true; Thread.Sleep(200); }
    SetCursorPos(at.X, at.Y); Button(1); Thread.Sleep(60);
    uint owner, pid; GetWindowThreadProcessId(own, out owner);
    var under = WindowFromPoint(at); GetWindowThreadProcessId(under, out pid);
    if (pid != owner) throw new Exception("another window lies there: " + Named(under));
  }
  static void Key(byte key) { keybd_event(key, 0, 0, IntPtr.Zero); keybd_event(key, 0, 2, IntPtr.Zero); }
  static void Click(uint down, uint up) { Button(down); Thread.Sleep(40); Button(up); Thread.Sleep(40); }
  public static string Do(string line) {
    var word = line.Split(' ');
    IntPtr answer;
    switch (word[0]) {
      case "hit":
        var all = new List<string>();
        for (int i = 1; i + 1 < word.Length; i += 2) {
          if (SendMessageTimeoutW(own, 0x84, IntPtr.Zero, Pack(At(word[i], word[i + 1])), 0, 5000, out answer) == IntPtr.Zero) throw new Exception("the window did not answer");
          all.Add(answer.ToString());
        }
        return string.Join(" ", all);
      case "middle": PostMessageW(own, 0x210, (IntPtr)0x207, Pack(Inside(word[1], word[2]))); return "ok";
      case "move": Move(At(word[1], word[2])); return "ok";
      case "left": Move(At(word[1], word[2])); Click(2, 4); return "ok";
      case "right": Move(At(word[1], word[2])); Click(8, 16); return "ok";
      case "double": Move(At(word[1], word[2])); Click(2, 4); Click(2, 4); return "ok";
      case "drag":
        Point from = At(word[1], word[2]), to = At(word[3], word[4]);
        Move(from); Button(2); Thread.Sleep(150);
        for (int i = 1; i <= 20; i++) { SetCursorPos(from.X + (to.X - from.X) * i / 20, from.Y + (to.Y - from.Y) * i / 20); Button(1); Thread.Sleep(20); }
        Thread.Sleep(300); Button(4); return "ok";
      case "escape": Key(27); return "ok";
      case "menu": Key(93); return "ok";
      case "type": foreach (char letter in line.Substring(5)) { Key((byte)char.ToUpperInvariant(letter)); Thread.Sleep(30); } return "ok";
      case "window":
        Rect r; GetWindowRect(own, out r);
        bool menu = false;
        EnumWindows((window, l) => { if (IsWindowVisible(window) && Named(window) == "#32768") menu = true; return true; }, IntPtr.Zero);
        return string.Join(" ", r.L, r.T, r.R - r.L, r.B - r.T, IsZoomed(own) ? 1 : 0, menu ? 1 : 0);
    }
    throw new Exception("no such command: " + line);
  }
}
'@
[Mouse]::Find($Process)
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  try { [Console]::Out.WriteLine([Mouse]::Do($line)) } catch { [Console]::Out.WriteLine("error $($_.Exception.InnerException.Message)") }
}
