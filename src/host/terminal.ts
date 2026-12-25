// Opens the system terminal running a CLI in its own interface, detached from Faber: the one-click way out when Faber cannot
// follow a CLI's output. Windows and macOS build a line for a shell, so every piece is checked first.
import { chmod, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { CLAUDE_SESSION_VARS } from '../core/signals.ts';
import { spawn, spawnDetached, type NativeChild } from '../native/index.ts';
import type { DetachedOptions, EnvChanges } from '../native/types.ts';

export interface TerminalCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
}

/** Characters a shell acts on even inside quotes; paths with accents or parentheses are fine. */
const UNSAFE = /["%&|<>^`$!\r\n]/;
export const isSafe = (cmd: TerminalCommand): boolean => ![cmd.command, ...cmd.args, cmd.cwd].some((part) => UNSAFE.test(part));

/** A CLI opened in a terminal is its own session, never part of the Claude Code session Faber may have been opened from. */
export const ownSessionEnv = (names: readonly string[]): EnvChanges =>
  Object.fromEntries(names.filter((name) => CLAUDE_SESSION_VARS.some((own) => own.toLowerCase() === name.toLowerCase())).map((name) => [name, null]));

/** One POSIX shell word for any text: inside single quotes nothing is special, and a quote is closed, escaped and reopened. */
export const shellWord = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * What `cmd` is given to open the CLI in a console of its own. The launcher quotes only a word with a space, and `start` takes
 * its first quoted word for the window's title: the space keeps it one. A word without a space that `cmd` would split is
 * refused, never quoted by hand. contract-request: verbatim command lines in the addon would take such a path too.
 */
export const windowsArgs = (cmd: TerminalCommand): string[] => {
  const words = [cmd.command, ...cmd.args];
  if (words.some((word) => !/[ \t]/.test(word) && /[,;=()]/.test(word))) throw new Error('cmd would split this word');
  return ['/c', 'start', 'Faber ', ...words];
};

const hidden = new Set<NativeChild>();
export const terminateHidden = (): void => {
  for (const child of hidden) {
    child.tree.terminate();
    child.close();
  }
  hidden.clear();
};

const onPath = async (name: string): Promise<string> => {
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    if (dir !== '' && (await stat(join(dir, name)).then((s) => s.isFile(), () => false))) return join(dir, name);
  }
  throw new Error(`${name} is not installed`);
};

/** The window that opens on each system. */
async function windowOf(cmd: TerminalCommand, env: EnvChanges): Promise<DetachedOptions> {
  if (process.platform === 'win32') {
    // By its full path: the project's folder is the current one, and a `cmd.exe` in it must never run.
    return { file: join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'cmd.exe'), args: windowsArgs(cmd), cwd: cmd.cwd, env };
  }
  if (process.platform === 'darwin') {
    const script = join(tmpdir(), `faber-${process.pid}.command`);
    await writeFile(script, `#!/bin/sh\ncd ${shellWord(cmd.cwd)} && exec ${[cmd.command, ...cmd.args].map((part) => `"${part}"`).join(' ')}\n`);
    await chmod(script, 0o755);
    return { file: '/usr/bin/open', args: ['-a', 'Terminal', script], env };
  }
  return { file: await onPath('x-terminal-emulator'), args: ['-e', cmd.command, ...cmd.args], cwd: cmd.cwd, env };
}

export async function openTerminalWindow(cmd: TerminalCommand): Promise<void> {
  if (!isSafe(cmd)) throw new Error('refusing to open a terminal with shell characters');
  const env = ownSessionEnv(Object.keys(process.env));
  // A test run shows no window: the CLI itself runs unseen, and ends with Faber.
  if (process.env['FABER_HIDDEN'] !== '1') return spawnDetached(await windowOf(cmd, env));
  const child = await spawn({ file: cmd.command, args: cmd.args, cwd: cmd.cwd, env });
  child.stdout.resume();
  child.stderr.resume();
  hidden.add(child);
}
