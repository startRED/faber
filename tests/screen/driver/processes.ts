// The system's process list, for the audit and the memory and processor readings (testkit/src/proctree.rs). Node has no
// call for it, so it asks Windows through CIM; a reading takes under a second, and nothing is read between readings.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export type Proc = { pid: number; parent: number; born: number; name: string; cpuMs: number; privateMb: number; renderer: boolean };

const run = promisify(execFile);
const SCRIPT = `$ErrorActionPreference = 'Stop'
$mem = @{}
Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess, WorkingSetPrivate | ForEach-Object { $mem[[int]$_.IDProcess] = $_.WorkingSetPrivate }
$rows = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate, KernelModeTime, UserModeTime, CommandLine | ForEach-Object {
  ,@([int]$_.ProcessId, [int]$_.ParentProcessId, $(if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc() } else { 0 }), $_.Name, ($_.KernelModeTime + $_.UserModeTime), $mem[[int]$_.ProcessId], [bool]($_.Name -like 'msedgewebview2*' -or $_.CommandLine -like '*--type=renderer*'))
}
ConvertTo-Json -InputObject @($rows) -Compress -Depth 3`;

export async function processes(): Promise<Proc[]> {
  if (process.platform !== 'win32') throw new Error('processes are only read on Windows');
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  const rows = JSON.parse(stdout) as Array<[number, number, number, string, number, number | null, boolean]>;
  // The system counts processor time in 100 ns ticks.
  return rows.map(([pid, parent, born, name, ticks, bytes, renderer]) => ({ pid, parent, born, name, cpuMs: ticks / 10_000, privateMb: (bytes ?? 0) / 1048576, renderer }));
}

/** `root` and what it started. A child born before its parent is another program that got a reused id. */
export function tree(list: Proc[], root: number): Proc[] {
  const found = list.filter((p) => p.pid === root);
  for (const parent of found) found.push(...list.filter((p) => p.parent === parent.pid && p.born >= parent.born && !found.includes(p)));
  return found;
}

export const same = (a: Proc, b: Proc) => a.pid === b.pid && a.born === b.born;
