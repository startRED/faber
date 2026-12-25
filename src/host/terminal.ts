// Opens the system terminal running a CLI in its own interface, detached from Faber: the one-click way out when Faber cannot
// follow a CLI's output. Windows and macOS build a line for a shell, so every piece is checked first.
import { chmod, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { IDENTITY_VARS } from '../core/proc.ts';
import { CLAUDE_SESSION_VARS } from '../core/signals.ts';
import { withoutLast } from '../lib/text.ts';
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

const OTHERS = new Set([...IDENTITY_VARS, ...CLAUDE_SESSION_VARS].map((name) => name.toLowerCase()));
/** A CLI opened in a terminal is its own session, never part of the one Faber may have been opened from, nor able to speak as it. */
export const ownSessionEnv = (names: readonly string[]): EnvChanges =>
  Object.fromEntries(names.filter((name) => OTHERS.has(name.toLowerCase())).map((name) => [name, null]));

/** One POSIX shell word for any text: inside single quotes nothing is special, and a quote is closed, escaped and reopened. */
export const shellWord = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/**
 * What `cmd` is given to open the CLI in a console of its own; `start` takes its first quoted word for the window's title. Every
 * word is in quotes: without them `cmd` splits a path with parentheses. None holds a quote or a character that acts inside them
 * (`isSafe`), and a `\` at the end is doubled, or the program would read the quote after it as part of the word.
 */
export const windowsLine = (cmd: TerminalCommand): string => {
  if (!isSafe(cmd)) throw new Error('refusing to open a terminal with shell characters');
  return `/c start "Faber" ${[cmd.command, ...cmd.args].map((word) => `"${word}${word.slice(withoutLast(word, '\\').length)}"`).join(' ')}`;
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
    return { file: join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'cmd.exe'), verbatim: windowsLine(cmd), cwd: cmd.cwd, env };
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
