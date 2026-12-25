// Finding the official CLIs on the user's computer, always as a program that starts without a shell.
import { readFileSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import { withoutLast } from '../lib/text.ts';
import type { Cli } from '../shared/store.ts';

export type { Cli };
/** What is asked of a computer, so tests can describe one without touching the disk. */
export interface Computer {
  windows: boolean;
  /** Whether a file is there. */
  exists: (path: string) => boolean;
  read: (path: string) => string;
}

const lower = (text: string): string => text.replace(/[A-Z]+/g, (part) => part.toLowerCase());

/** The quoted paths after `%dp0%` or `%~dp0` in an npm shim, relative to the shim's folder. */
function shimTargets(shim: string): string[] {
  return [...shim.matchAll(/"(?:%~dp0|%dp0%)/gi)].flatMap((mark) => {
    const start = mark.index + mark[0].length;
    const end = shim.indexOf('"', start);
    const target = end < 0 ? '' : shim.slice(start, end).replace(/^\\/, '');
    return target && !target.includes('%') ? [target] : [];
  });
}

/** What npm's `.cmd` shim starts: a native program, or `node` with a script. */
function behindShim(dir: string, shim: string, dirs: readonly string[], { exists, read }: Computer): Cli | null {
  const at = (folder: string, file: string): string => `${withoutLast(folder, '\\')}\\${file}`;
  const targets = shimTargets(read(shim)).map((target) => at(dir, target));
  const program = targets.findLast((target) => lower(target).endsWith('.exe') && !lower(target).endsWith('node.exe'));
  if (program !== undefined && exists(program)) return { command: program, prefix: [] };
  const script = targets.findLast((target) => /\.[cm]?js$/.test(lower(target)));
  const node = [dir, ...dirs].map((folder) => at(folder, 'node.exe')).find(exists);
  return script !== undefined && node !== undefined ? { command: node, prefix: [script] } : null;
}

/** Finds a CLI on PATH without a shell. On Windows, npm installs `.cmd` shims, which cannot be started without a shell, so
 * Faber reads the shim and runs what it points to. */
export function resolveCli(name: string, pathVar: string, computer: Computer): Cli | null {
  const { windows, exists } = computer;
  // A relative one (`.`) would find a program in whatever folder is the current one, a project's included.
  const dirs = pathVar.split(windows ? ';' : ':').filter((dir) => (windows ? win32 : posix).isAbsolute(dir));
  for (const dir of dirs) {
    const path = `${withoutLast(dir, windows ? '\\' : '/')}${windows ? '\\' : '/'}${name}`;
    if (!windows) {
      if (exists(path)) return { command: path, prefix: [] };
      continue;
    }
    if (exists(`${path}.exe`)) return { command: `${path}.exe`, prefix: [] };
    const found = exists(`${path}.cmd`) ? behindShim(dir, `${path}.cmd`, dirs, computer) : null;
    if (found) return found;
  }
  return null;
}

/** Finds a CLI on PATH, then in the folders the official installers use, which an app started from the desktop may not have
 * on its PATH: the native installer's `~/.local/bin` (https://code.claude.com/docs/en/setup), npm's global folder and
 * Antigravity's `%LOCALAPPDATA%\agy\bin` on Windows, and Homebrew's on macOS. */
export function findIn(name: string, pathVar: string, env: (name: string) => string | undefined, computer: Computer): Cli | null {
  const below = (variable: string, folder: string): string[] => {
    const base = env(variable);
    return base === undefined ? [] : [`${base}${folder}`];
  };
  const dirs = computer.windows
    ? [pathVar, ...below('USERPROFILE', '\\.local\\bin'), ...below('APPDATA', '\\npm'), ...below('LOCALAPPDATA', '\\agy\\bin')]
    : [pathVar, ...below('HOME', '/.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  return resolveCli(name, dirs.join(computer.windows ? ';' : ':'), computer);
}

/** Nothing for a shim that is not text. */
const textOf = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return '';
  }
};
const thisComputer: Computer = {
  windows: process.platform === 'win32',
  exists(path) {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  },
  read(path) {
    try {
      return textOf(readFileSync(path));
    } catch {
      return '';
    }
  },
};
const findOn = (name: string, computer: Computer, first?: string): Cli | null =>
  findIn(name, [...(first === undefined ? [] : [first]), process.env.PATH ?? ''].join(computer.windows ? ';' : ':'), (variable) => process.env[variable], computer);
/** Looks the CLI up on this computer. */
export const findCli = (name: string): Cli | null => findOn(name, thisComputer);

const isFile = (path: string): Promise<boolean> => stat(path).then((own) => own.isFile(), () => false);
/** The same without holding the main loop: PATH is often long, and every place on it is asked of the disk at once. `first` is a
 * folder looked in before it. */
export async function findCliSoon(name: string, first?: string): Promise<Cli | null> {
  const [found, texts] = [new Map<string, boolean>(), new Map<string, string>()];
  // Each round asks at once for all the last one missed. An npm shim takes three: it is there, it is read, and what it names is found.
  for (;;) {
    const [places, shims] = [new Set<string>(), new Set<string>()];
    const cli = findOn(name, {
      ...thisComputer,
      exists: (path) => found.get(path) ?? (places.add(path), false),
      read: (path) => texts.get(path) ?? (shims.add(path), ''),
    }, first);
    if (places.size === 0 && shims.size === 0) return cli;
    await Promise.all([
      ...[...places].map(async (path) => void found.set(path, await isFile(path))),
      ...[...shims].map(async (path) => void texts.set(path, textOf(await readFile(path).catch(() => Buffer.of())))),
    ]);
  }
}
/** Where a program is, remembered while it stays there. One that is missing is looked for each time: the person may just have
 * installed it. */
export function remembered(find: () => Promise<string | undefined>): () => Promise<string | undefined> {
  let known: string | undefined;
  let looking: Promise<string | undefined> | undefined;
  return async () => {
    if (known !== undefined && (await isFile(known))) return known;
    looking ??= find().finally(() => (looking = undefined));
    return (known = await looking);
  };
}

/** A cheap stand-in for the installed version: the size and modified time of the program and of each script given to it. It
 * changes when the CLI is updated or downgraded, and costs a few file reads of metadata, never a process. */
export function stamp({ command, prefix }: Cli): string {
  return [command, ...prefix].flatMap((path) => {
    try {
      const file = statSync(path, { bigint: true });
      return [`${file.size}:${file.mtimeNs}`];
    } catch {
      return [];
    }
  }).join(';');
}
