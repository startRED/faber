# The processes of the app under measure, read without ending or changing anything. One request per input line, one JSON
# answer per line: "tree <pid>" (that process and its descendants: name, kind, private working set, CPU seconds) and
# "with <text>" (the pids whose command line holds the text, used to find what a run left in its own folder).
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Mem {
  [StructLayout(LayoutKind.Sequential)]
  public struct Counters {
    public uint cb; public uint faults;
    public UIntPtr peakWs, ws, peakPaged, paged, peakNonPaged, nonPaged, pagefile, peakPagefile, privateUsage, privateWs;
    public ulong sharedCommit;
  }
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", EntryPoint = "K32GetProcessMemoryInfo")] static extern bool Info(IntPtr process, ref Counters counters, uint size);
  public static long PrivateWorkingSet(int pid) {
    IntPtr handle = OpenProcess(0x1000, false, pid);
    if (handle == IntPtr.Zero) return -1;
    Counters c = new Counters();
    c.cb = (uint)Marshal.SizeOf(typeof(Counters));
    bool read = Info(handle, ref c, c.cb);
    CloseHandle(handle);
    return read ? (long)c.privateWs.ToUInt64() : -1;
  }
}
'@

function Processes { Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine, CreationDate, KernelModeTime, UserModeTime }

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $verb, $arg = $line -split ' ', 2
  if ($verb -eq 'tree') {
    $all = @(Processes)
    $found = @($all | Where-Object { $_.ProcessId -eq [int]$arg })
    $ids = @{}
    foreach ($p in $found) { $ids[[int]$p.ProcessId] = $p }
    for ($i = 0; $i -lt $found.Count; $i++) {
      $parent = $found[$i]
      foreach ($p in $all) {
        # A child is born after its parent: an older process that only shares the id is not ours.
        if ($p.ParentProcessId -eq $parent.ProcessId -and $p.CreationDate -ge $parent.CreationDate -and -not $ids.ContainsKey([int]$p.ProcessId)) {
          $ids[[int]$p.ProcessId] = $p
          $found += $p
        }
      }
    }
    $rows = @($found | ForEach-Object {
      $kind = if ($_.CommandLine -match '--type=([\w-]+)') { $Matches[1] } else { 'main' }
      if ($_.CommandLine -match '--utility-sub-type=([\w.]+)') { $kind = $Matches[1] }
      [pscustomobject]@{ pid = $_.ProcessId; name = $_.Name; kind = $kind; bytes = [Mem]::PrivateWorkingSet($_.ProcessId); cpu = ($_.KernelModeTime + $_.UserModeTime) / 1e7 }
    })
    [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject $rows))
  } elseif ($verb -eq 'with') {
    $rows = @(Processes | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.IndexOf($arg, [StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { $_.ProcessId })
    [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject $rows))
  }
  [Console]::Out.Flush()
}
