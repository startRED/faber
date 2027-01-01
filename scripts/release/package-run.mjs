// Drives an unpacked or installed Faber as a person's own programs would: through its command line. Shared by the proof on
// this PC (prove-package.mjs) and the one that installs for real (prove-install.mjs).
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const FAKE = path.join(import.meta.dirname, '../compare/fake-cli.mjs');
const AGY = path.join(import.meta.dirname, '../../tests/node/host/support/agy_with_tools.mjs');

/** Two AI CLIs installed as npm installs one: one answers any words with a recorded reply and writes its calls in `world`, the
 * other is an Antigravity that uses one of Faber's tools for every message. */
export function standIn(npm, world) {
  const own = path.join(npm, 'node_modules/faber-stand-in');
  mkdirSync(own, { recursive: true });
  mkdirSync(path.join(world, 'fake'), { recursive: true });
  writeFileSync(path.join(world, 'fake/use.json'), JSON.stringify({ claude: { file: 'claude/chat.jsonl', any: true } }));
  writeFileSync(path.join(own, 'cli.mjs'), `const FAKE = ${JSON.stringify(FAKE)};
process.argv = [process.argv[0], FAKE, ${JSON.stringify(world)}, 'claude', ...process.argv.slice(2)];
await import(${JSON.stringify(pathToFileURL(FAKE).href)});
`);
  writeFileSync(path.join(npm, 'claude.cmd'), '@ECHO off\r\nnode "%~dp0\\node_modules\\faber-stand-in\\cli.mjs" %*\r\n');
  writeFileSync(path.join(own, 'agy.mjs'), `process.argv = [process.argv[0], ${JSON.stringify(AGY)}, ${JSON.stringify(world)}];
await import(${JSON.stringify(pathToFileURL(AGY).href)});
`);
  writeFileSync(path.join(npm, 'agy.cmd'), '@ECHO off\r\nnode "%~dp0\\node_modules\\faber-stand-in\\agy.mjs" %*\r\n');
}

/** Looks for console windows that show up from now on, however shortly. `seen` ends the look. */
export async function consoles() {
  const looking = spawn(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'console-windows.ps1')], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  looking.stdout.on('data', (text) => { out += text; });
  const ended = new Promise((done) => looking.once('close', done));
  await eventually('The look for windows did not start', () => out.includes('ready'), 60_000);
  const lines = () => out.split(/\r?\n/).filter((line) => line && line !== 'ready');
  return {
    async seen() { looking.stdin.end('stop\n'); await ended; return lines(); },
    /** Until one shows up. */
    one: () => eventually('The look saw no console window', () => lines().length > 0, 60_000),
  };
}

export async function eventually(label, check, ms = 120_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) { last = error; }
    await pause(300);
  }
  throw new Error(`${label}${last ? ` (${last.message})` : ''}`);
}

/** PowerShell that asks the window of process `pid` to close and leaves the process in `$window`. The command line answers a little
 * before the window is there, and Windows then closes nothing without a word: `$asked` counts the times it took. */
export const closeWindow = (pid) => `$window = Get-Process -Id ${pid}; $asked = 1
  while (-not $window.CloseMainWindow()) { if ($window.HasExited -or $asked -ge 600) { throw 'It has no window to close' }; $asked++; Start-Sleep -Milliseconds 50; $window.Refresh() }`;

/** What the windows of process `pid` show, one element a line, as Windows tells a screen reader: `Button: Settings | Settings
 * (Ctrl ,) · v2.1.0`. With `press`, also presses the first button whose name begins so, or the `Last` one, and answers null when there is none. */
export function onScreen(pid, press, which = 'First') {
  const text = powershell(`Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes; $a = [Windows.Automation.AutomationElement];
    $mine = New-Object Windows.Automation.PropertyCondition($a::ProcessIdProperty, ${pid});
    $all = foreach ($w in $a::RootElement.FindAll('Children', $mine)) { $w.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition) };
    ${press === undefined ? '' : `$press = '${press.replaceAll("'", "''")}';
    $button = $all | Where-Object { $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.Name.StartsWith($press) } | Select-Object -${which} 1;
    if (-not $button) { 'none to press'; return }; $how = $null;
    # Windows offers "expand" in place of "press" for a button that opens a panel (aria-expanded).
    if ($button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$how)) { $how.Invoke() }
    else { $button.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern).Expand() };`}
    $all | ForEach-Object { try { "$($_.Current.ControlType.ProgrammaticName.Replace('ControlType.', '')): $($_.Current.Name) | $($_.Current.HelpText)" } catch { } }`);
  const lines = text.split(/\r?\n/).filter(Boolean);
  return lines[0] === 'none to press' ? null : lines;
}

/** Calls the command line `exe` again and again from `many` places, as scripts and other programs do, also while an update
 * replaces it. `stop` answers how many calls there were and how many found no command line. */
export function calling(exe, args, env, many = 4) {
  const seen = { calls: 0, missing: 0 };
  const open = new Set();
  let going = true;
  const loops = Array.from({ length: many }, async () => {
    while (going) {
      seen.calls += 1;
      await new Promise((done) => {
        const child = spawn(exe, args, { env, windowsHide: true, stdio: 'ignore' });
        open.add(child);
        child.once('error', () => { seen.missing += 1; done(); }).once('exit', done).once('close', () => open.delete(child));
      });
      await pause(25);
    }
  });
  return {
    async stop() {
      going = false;
      const late = setTimeout(() => open.forEach((child) => child.kill()), 15_000);
      await Promise.all(loops);
      clearTimeout(late);
      return seen;
    },
  };
}

export function powershell(source) {
  const home = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0');
  const encoded = Buffer.from(`$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; ${source}`, 'utf16le').toString('base64');
  const result = spawnSync(path.join(home, 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { windowsHide: true, encoding: 'utf8', timeout: 180_000, env: { ...process.env, PSModulePath: path.join(home, 'Modules') } });
  if (result.status !== 0) throw new Error(result.stderr || `PowerShell ended with ${result.status}`);
  return result.stdout.trim();
}

/** Who has `file` open, to read it or to run it, as Windows' Restart Manager tells an installer that asks. With `until`, first
 * waits that many milliseconds for nobody to have had it open for a second. */
export const holdersOf = (file, until = 0) => JSON.parse(powershell(`Add-Type -TypeDefinition '
  using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
  public static class Rm {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)] struct Info { public int Pid; public long Start;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
      public int Type; public uint Status; public uint Session; public int Restartable; }
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int f, StringBuilder key);
    [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
    [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint n, string[] files, uint a, IntPtr apps, uint s, IntPtr services);
    [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint needed, ref uint n, [In, Out] Info[] list, out uint reasons);
    public static string[] Of(string file) { uint h, needed, n = 256, why; var all = new List<string>(); var list = new Info[256];
      if (RmStartSession(out h, 0, new StringBuilder(64)) != 0) throw new Exception("no Restart Manager");
      try { RmRegisterResources(h, 1, new[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero); int code = RmGetList(h, out needed, ref n, list, out why);
        if (code != 0) throw new Exception("Restart Manager said " + code); for (int i = 0; i < n; i++) all.Add(list[i].Pid + " " + list[i].App); }
      finally { RmEndSession(h); } return all.ToArray(); } }'
  $free = 0; $end = [Environment]::TickCount + ${until}
  do { $who = @([Rm]::Of('${file}')); if ($who.Count) { $free = 0 } else { $free++ }; if (${until} -gt 0) { Start-Sleep -Milliseconds 50 } } while ($free -lt 20 -and [Environment]::TickCount -lt $end)
  ConvertTo-Json -Compress -InputObject $who`));

/** The processes of the program at `exe`, and of nothing else that has its name. */
export const processesOf = (exe) => JSON.parse(powershell(`ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter "Name='${path.basename(exe)}'" |
  Where-Object { $_.ExecutablePath -eq '${exe}' } | ForEach-Object { @{ pid = $_.ProcessId; parent = $_.ParentProcessId; line = $_.CommandLine; memory = $_.WorkingSetSize } })`));

/** A Faber in `folder`: `env` is all it hears, and `data` its data folder. */
export function faber({ folder, env, data }) {
  const exe = path.join(folder, 'faber.exe');
  /** One command, by the command line it came with: what it answered, or an error with what it said. */
  const ask = (...args) => {
    const { status, stdout, stderr } = spawnSync(path.join(folder, 'bin/faber.exe'), ['--json', '--no-start', '--data', data, ...args], { env, windowsHide: true, encoding: 'utf8', timeout: 120_000 });
    if (status !== 0) throw new Error(`faber ${args[0]} ended with ${status}: ${stdout}${stderr}`);
    return stdout.trim().split('\n').map((line) => JSON.parse(line)).at(-1);
  };
  const read = (id) => JSON.parse(readFileSync(path.join(data, 'conversations', `${id}.json`), 'utf8')).messages.map(({ role, text, status }) => ({ role, text, ...(status && { status }) }));
  return {
    exe,
    ask,
    open(args = []) {
      // Not `windowsHide`: Windows would then hide the program's first window too.
      const child = spawn(exe, args, { env, stdio: 'ignore' });
      child.unref();
      return { pid: child.pid, ended: new Promise((done) => child.once('exit', done)), kill: () => child.kill() };
    },
    ready: (ms) => eventually('Faber did not answer its command line', () => ask('status'), ms),
    /** Sends `text`, waits for the whole answer and gives the conversation's id. */
    async say(text, to) {
      const id = ask('call', 'send', JSON.stringify({ req: { conversationId: to ?? null, area: 'chat', projectId: null, text, images: [], files: [], choice: { vendor: 'claude' } }, access: null }));
      await eventually(`No answer to "${text}"`, () => {
        const messages = read(id);
        return messages.at(-2)?.text === text && messages.at(-1).status === 'done';
      }, 60_000);
      return id;
    },
    /** Has the stand-in of Antigravity use a tool in `project`; answers what it said and which tools it was given. */
    async tool(project) {
      // As the first look of Settings: until then nobody knows that it is signed in.
      ask('call', 'setup_check', JSON.stringify({ vendor: 'antigravity' }));
      const id = ask('call', 'send', JSON.stringify({ req: { conversationId: null, area: 'project', projectId: project, text: 'Use a tool', images: [], files: [], choice: { vendor: 'gemini' } }, access: null }));
      const reply = await eventually('Antigravity did not answer', () => { const last = read(id).at(-1); return ['done', 'error'].includes(last.status) && last; }, 90_000);
      if (reply.status === 'error') throw new Error(`Antigravity failed: ${readFileSync(path.join(data, 'conversations', `${id}.json`), 'utf8')}`);
      return JSON.parse(reply.text);
    },
    /** Has an Antigravity in `world` start its tool server and read nothing more of it, ends whoever owns the server with `end`
     * (given the CLI's process id) and answers how long the server's two processes lived after that. */
    async serverEnds(project, world, end) {
      const deaf = path.join(world, 'deaf');
      writeFileSync(deaf, '');
      await this.tool(project);
      rmSync(deaf);
      const server = Number(readFileSync(path.join(world, 'servers.txt'), 'utf8').trim().split('\n').at(-1));
      const starter = () => processesOf(path.join(folder, 'bin/faber.exe')).find((row) => row.pid === server);
      const program = () => processesOf(exe).find((row) => row.parent === server);
      await pause(1500);
      const [outer, inner] = [starter(), program()];
      if (!outer || !inner) throw new Error('The tool server ended before its owner');
      const began = performance.now();
      await end(outer.parent);
      const lives = (pid) => { try { return process.kill(pid, 0); } catch { return false; } };
      await eventually('The tool server outlived its owner', () => !lives(outer.pid) && !lives(inner.pid), 10_000);
      return Math.round(performance.now() - began);
    },
    /** The conversation as its file holds it, which is what the other Faber finds. */
    read,
    processes: () => processesOf(exe),
    /** Asks each window of process `pid` to close, as its close button does. */
    closeWindow: (pid) => powershell(closeWindow(pid)),
  };
}
