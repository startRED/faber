// Opens the system terminal running a CLI in its own interface, detached from Faber: the one-click way out when Faber cannot
// follow a CLI's output. Windows and macOS build a line for a shell, so every piece is checked first.
import { spawn, type ChildProcess } from 'node:child_process';
import { writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_SESSION_VARS } from '../core/signals.ts';

export interface TerminalCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

/** Characters a shell acts on even inside quotes; paths with accents or parentheses are fine. */
const UNSAFE = /["%&|<>^`$!\r\n]/;
export const isSafe = (cmd: TerminalCommand): boolean => ![cmd.command, ...cmd.args, cmd.cwd].some((part) => UNSAFE.test(part));

/** A CLI opened in a terminal is its own session, never part of the Claude Code session Faber may have been opened from. */
export const ownSessionEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !CLAUDE_SESSION_VARS.some((own) => own.toLowerCase() === name.toLowerCase())));

/** One POSIX shell word for any text: inside single quotes nothing is special, and a quote is closed, escaped and reopened. */
export const shellWord = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

const hidden = new Set<ChildProcess>();
export const terminateHidden = (): void => {
  for (const child of hidden) child.kill();
  hidden.clear();
};

const started = (child: ChildProcess): Promise<void> =>
  new Promise((done, failed) => {
    child.once('error', failed);
    child.once('spawn', () => done());
  });

export async function openTerminalWindow(cmd: TerminalCommand): Promise<void> {
  if (!isSafe(cmd)) throw new Error('refusing to open a terminal with shell characters');
  const env = ownSessionEnv(process.env);
  const common = { cwd: cmd.cwd, env, detached: true, stdio: 'ignore' } as const;
  let child: ChildProcess;
  if (process.env['FABER_HIDDEN'] === '1') {
    child = spawn(cmd.command, [...cmd.args], { ...common, detached: false, windowsHide: true });
    hidden.add(child);
  } else {
    const quoted = [cmd.command, ...cmd.args].map((part) => `"${part}"`).join(' ');
    if (process.platform === 'win32') {
      // By its full path: the project's folder is the current one, and a `cmd.exe` in it must never run.
      const shell = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'cmd.exe');
      // `start` gives the CLI a console of its own; the arguments go verbatim so cmd reads the quoting as written.
      child = spawn(shell, [`/c start "Faber" ${quoted}`], { ...common, windowsVerbatimArguments: true });
    } else if (process.platform === 'darwin') {
      const script = join(tmpdir(), `faber-${process.pid}.command`);
      await writeFile(script, `#!/bin/sh\ncd ${shellWord(cmd.cwd)} && exec ${quoted}\n`);
      await chmod(script, 0o755);
      child = spawn('/usr/bin/open', ['-a', 'Terminal', script], common);
    } else {
      child = spawn('x-terminal-emulator', ['-e', cmd.command, ...cmd.args], common);
    }
  }
  child.unref();
  await started(child);
}
