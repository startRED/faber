// The system's process list, for the audit and the memory and processor readings (testkit/src/proctree.rs). Faber's own addon
// reads it in milliseconds; asking Windows through PowerShell took a second or more, three to five times in every scenario.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { processes as listed } from '../../../src/native/index.ts';

export type Proc = { pid: number; parent: number; born: number; name: string; cpuMs: number; privateMb: number; renderer: boolean; role: string };

const run = promisify(execFile);
/** What each process was started as, by its number and its birth: only the command line says it, and it never changes. */
const roles = new Map<string, string>();
const keyOf = (p: Proc) => `${p.pid} ${p.born}`;

/** Every process now. Its `role` is only right after `withRoles`. */
export async function processes(): Promise<Proc[]> {
  // The system counts in 100 ns ticks.
  return (await listed()).map((p) => ({
    pid: p.pid, parent: p.parent, born: Number(p.created) / 10_000, name: p.name, cpuMs: p.cpu / 10_000, privateMb: p.privateBytes / 1048576,
    renderer: p.name.startsWith('msedgewebview2'), role: 'main',
  }));
}

/** The same processes with their roles: `main`, `stand-in` (the fake CLI), or Chromium's own word, such as `renderer`. */
export async function withRoles(list: Proc[]): Promise<Proc[]> {
  const unknown = list.filter((p) => !roles.has(keyOf(p)));
  if (unknown.length) {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter '${unknown.map((p) => `ProcessId=${p.pid}`).join(' OR ')}' -Property ProcessId, CommandLine | ForEach-Object { ,@([int]$_.ProcessId, $(if ($_.CommandLine -like '*fake-cli.ts*') { 'stand-in' } elseif ($_.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'main' })) })`],
      { windowsHide: true });
    for (const [pid, role] of JSON.parse(stdout) as Array<[number, string]>) roles.set(keyOf(unknown.find((p) => p.pid === pid)!), role);
  }
  return list.map((p) => {
    const role = roles.get(keyOf(p)) ?? p.role;
    return { ...p, role, renderer: p.renderer || role === 'renderer' };
  });
}

/** `root` and what it started. A child born before its parent is another program that got a reused id. */
export function tree(list: Proc[], root: number): Proc[] {
  const found = list.filter((p) => p.pid === root);
  for (const parent of found) found.push(...list.filter((p) => p.parent === parent.pid && p.born >= parent.born && !found.includes(p)));
  return found;
}

export const same = (a: Proc, b: Proc) => a.pid === b.pid && a.born === b.born;

/** The processes whose command line names one of these paths, whoever started them. Control characters go: PowerShell writes
 * some raw, and one odd program on the PC made the whole list unreadable. */
export async function naming(paths: string[]): Promise<Array<{ pid: number; name: string }>> {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Property ProcessId, Name, CommandLine | ForEach-Object { ,@([int]$_.ProcessId, $_.Name, ($_.CommandLine -replace "[\\x00-\\x1f]", " ")) })'],
    { maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  const plain = (text: string) => text.toLowerCase().replaceAll('/', '\\');
  const wanted = paths.map(plain);
  return (JSON.parse(stdout) as Array<[number, string, string | null]>)
    .filter(([pid, , line]) => pid !== process.pid && line !== null && wanted.some((one) => plain(line).includes(one)))
    .map(([pid, name]) => ({ pid, name }));
}
