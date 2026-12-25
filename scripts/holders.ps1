# Says who has $File open, as Windows' Restart Manager sees it, each time that changes. -Once answers at once.
param([string]$File, [string]$Out, [switch]$Once)
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Rm {
  [StructLayout(LayoutKind.Sequential, Pack = 4)] public struct Unique { public int Pid; public long Start; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)] public struct Info { public Unique Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
    public int Type; public uint Status; public uint Session; [MarshalAs(UnmanagedType.Bool)] public bool Restartable; }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int f, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint n, string[] files, uint a, IntPtr apps, uint s, IntPtr services);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint needed, ref uint n, [In, Out] Info[] list, out uint reasons);
  public static string Who(string file) {
    uint h; var key = new StringBuilder(64); if (RmStartSession(out h, 0, key) != 0) return "no session";
    try { RmRegisterResources(h, 1, new[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero); uint needed, n = 64, why; var list = new Info[64];
      int r = RmGetList(h, out needed, ref n, list, out why); if (r != 0) return "error " + r; var said = new List<string>();
      for (int i = 0; i < n; i++) said.Add(list[i].Process.Pid + " " + list[i].App + " type" + list[i].Type); said.Sort(); return string.Join(", ", said); }
    finally { RmEndSession(h); } } }
'@
if ($Once) { [Rm]::Who($File); exit }
$last = $null
while ($true) {
  $who = if (Test-Path -LiteralPath $File) { [Rm]::Who($File) } else { 'no file' }
  if ($who -ne $last) { $last = $who; Add-Content -LiteralPath $Out -Value "$([DateTime]::UtcNow.ToString('o').Substring(0,23))Z holds: $who" }
  Start-Sleep -Milliseconds 60
}
