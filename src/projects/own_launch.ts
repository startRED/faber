// What a session gets of the person's own servers (`core/own_servers.ts`): Projects in Full access only, the same rule as the
// catalog's servers, without the ones switched off for the project.
import { statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, posix, win32 } from 'node:path';
import type { Permissions, ServerLaunch } from '../contract/driver.ts';
import { fullName, withinLimits } from '../core/own_servers.ts';
import { withoutLast } from '../lib/text.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import type { Area, OwnServer } from '../shared/model.ts';
import { type Cli, findCli } from '../store/cli.ts';

/** What one start is, as far as these servers go. */
export interface Asked {
  readonly area: Area;
  readonly permissions: Permissions;
  /** The full names of the servers switched off. */
  readonly disabled: readonly string[];
}
/** The servers of one start and what tells them apart from the next one's. */
export interface OwnSession {
  readonly servers: readonly ServerLaunch[];
  readonly identity?: string;
  /** `own_servers.FOLDER` in Faber's data, for the file a CLI reads them from and npm's empty folder. */
  readonly folder: string;
}

const offered = (saved: readonly OwnServer[], { area, permissions, disabled }: Asked): OwnServer[] =>
  area === 'project' && permissions === 'dontAsk' ? withinLimits(saved).filter((server) => !disabled.includes(fullName(server))) : [];

/** Read from what is saved, never from the disk the programs are on. */
export const identity = (saved: readonly OwnServer[], asked: Asked): string | undefined =>
  offered(saved, asked).map((server) => `${server.name}@${server.revision ?? ''}`).sort(byteOrder).join(',') || undefined;
/** The catalog's server identity with the person's own after it. */
export const joined = (catalog: string, own: string | undefined): string => (own === undefined ? catalog : `${catalog}+${own}`);
/** Ends the identity of a Codex thread that began with Faber's tool to open servers: it keeps the tools of its first turn. */
const OPENS = '+open';
export const opening = (own: string | undefined): string => (own === undefined ? OPENS.slice(1) : own + OPENS);
export const withoutOpening = (identity: string): string => (identity.endsWith(OPENS) ? identity.slice(0, -OPENS.length) : identity);

/** Loaded by `node` before npm's script, from the folder it is in. */
const LEAVE_PROJECT = "process.chdir(require('node:path').join(__dirname, 'npm'));\n";
/** `npm` or `npx`, however written. */
const isNpm = (command: string): boolean => /(?:^|[/\\])np[mx](?:\.[^/\\]*)?$/i.test(command);

/**
 * The CLI starts servers in the project: without this a repository's `node_modules` or `.npmrc` would stand in for the package.
 * npm takes its local packages, their bins and the project `.npmrc` from the folder `--prefix` names (`@npmcli/config`
 * `loadLocalPrefix`, https://docs.npmjs.com/cli/configuring-npm/folders), and on Windows the variable stops `cmd` from running a
 * file of the working folder. The package itself still runs in the working folder, whose `node_modules/.bin` comes first in its
 * PATH (a `node.exe` there would be the one that runs), so npm's own process leaves the project before it reads anything.
 */
async function apart(folder: string, prefix: readonly string[]): Promise<string[]> {
  const neutral = join(folder, 'npm');
  await mkdir(neutral, { recursive: true });
  if (prefix.length === 0) return ['--prefix', neutral];
  const leave = join(folder, 'leave-project.cjs');
  if ((await readFile(leave, 'utf8').catch(() => undefined)) !== LEAVE_PROJECT) await writeFile(leave, LEAVE_PROJECT);
  return ['--require', leave, ...prefix, '--prefix', neutral];
}

async function launchOf(server: OwnServer, folder: string, find: (command: string) => Cli | null): Promise<ServerLaunch | undefined> {
  const name = fullName(server);
  if (server.url) return { name, command: '', args: [], env: {}, remote: { url: server.url, headers: { ...server.headers } } };
  const command = server.command ?? '';
  const found = find(command);
  if (found === null) return undefined;
  const own = server.args ?? [];
  if (!isNpm(command)) return { name, command: found.command, args: [...found.prefix, ...own], env: { ...server.env } };
  const before = await apart(folder, found.prefix).catch(() => undefined);
  return before && { name, command: found.command, args: [...before, ...own], env: { ...server.env, NoDefaultCurrentDirectoryInExePath: '1' } };
}

/** A program that cannot be found is left out: the CLI would only fail to start it. */
export async function session(saved: readonly OwnServer[], asked: Asked, folder: string, find: (command: string) => Cli | null = resolve): Promise<OwnSession> {
  const servers: ServerLaunch[] = [];
  for (const server of offered(saved, asked)) {
    const launch = await launchOf(server, folder, find);
    if (launch) servers.push(launch);
  }
  const all = identity(saved, asked);
  return { servers, ...(all === undefined ? {} : { identity: all }), folder };
}

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() === true;

/**
 * Node's own `npm` and `npx` are a `.cmd` shim that cannot start without a shell, so they resolve to `node` with the tool's
 * script from the same install, whatever the shim contains. Any other name is not found here.
 */
export function nodeTool(name: string, pathVar: string, windows: boolean, exists: (path: string) => boolean): Cli | null {
  if (name !== 'npm' && name !== 'npx') return null;
  const slash = windows ? '\\' : '/';
  const script = ['node_modules', 'npm', 'bin', `${name}-cli.js`].join(slash);
  // A folder said from the current one (`.`) would start a program of the project's.
  for (const entry of pathVar.split(windows ? ';' : ':').filter((dir) => (windows ? win32 : posix).isAbsolute(dir))) {
    const dir = withoutLast(entry, windows ? '\\' : '/');
    const node = `${dir}${slash}${windows ? 'node.exe' : 'node'}`;
    // A Unix install keeps the package beside the prefix: <prefix>/bin/npm and <prefix>/lib/node_modules/npm.
    const cli = windows ? `${dir}\\${script}` : `${dir.slice(0, Math.max(0, dir.lastIndexOf('/')))}/lib/${script}`;
    if ([`${dir}${slash}${name}${windows ? '.cmd' : ''}`, node, cli].every(exists)) return { command: node, prefix: [cli] };
  }
  return null;
}

/** The program a command names on this computer, never through a shell: a full path to a program, or a name on PATH, where npm's
 * `.cmd` shims (`npx` on Windows) resolve to `node` and their script. */
export function resolve(command: string): Cli | null {
  if (/[/\\]/.test(command)) {
    const script = ['.cmd', '.bat'].includes(extname(command).toLowerCase());
    return isAbsolute(command) && !script && isFile(command) ? { command, prefix: [] } : null;
  }
  const name = command.replace(/\.(?:cmd|exe)$/, '');
  return nodeTool(name, process.env.PATH ?? '', process.platform === 'win32', isFile) ?? findCli(name);
}
