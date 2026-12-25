// A program of the case's own where an engine only starts a real `.exe`: GitHub's command line, the server of a local model.
// The `.exe` does one thing: it starts Node on the script beside it, with the words and the environment it was given.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** The compiler that comes with every Windows; it knows C# 5. */
const COMPILER = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const source = (node) => `using System;
using System.Diagnostics;
using System.IO;
static class StandIn {
  static int Main() {
    string line = Environment.CommandLine;
    // The words exactly as they came, after the program's own name.
    int end = line.StartsWith("\\"") ? line.IndexOf('"', 1) + 1 : line.IndexOf(' ');
    string words = end > 0 && end < line.Length ? line.Substring(end) : "";
    string script = Path.ChangeExtension(Process.GetCurrentProcess().MainModule.FileName, ".mjs");
    var start = new ProcessStartInfo(@"${node}", "\\"" + script + "\\"" + words) { UseShellExecute = false };
    using (var child = Process.Start(start)) { child.WaitForExit(); return child.ExitCode; }
  }
}
`;

/** Puts the program at `file`, which runs the `.mjs` of the same name beside it. Compiled once, kept in `cache`. */
export function standIn(file, cache) {
  if (process.platform !== 'win32') throw new Error('a program of a case is made with the compiler of Windows');
  const text = source(process.execPath);
  const made = path.join(cache, `stand-in-${createHash('sha256').update(text).digest('hex').slice(0, 12)}.exe`);
  if (!existsSync(made)) {
    mkdirSync(cache, { recursive: true });
    const part = path.join(cache, `stand-in-${process.pid}`);
    writeFileSync(`${part}.cs`, text);
    execFileSync(COMPILER, ['/nologo', '/target:exe', `/out:${part}.exe`, `${part}.cs`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    renameSync(`${part}.exe`, made);
    rmSync(`${part}.cs`);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  copyFileSync(made, file);
}
