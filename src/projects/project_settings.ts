// What a project folder holds that can run commands by itself: Claude Code's project settings (hooks, `env`, allow rules,
// server approvals), `.mcp.json` servers, and the skills, commands, agents, workflows and hook scripts under `.claude`; and
// `.codex`, whose servers and hooks Codex starts as soon as it takes the folder as trusted; and what Antigravity runs from
// `.agents` with the first message, asking nobody. Each CLI loads its project sources whole or not at all, so they load only
// when the person trusted those exact contents: a cloned repository's hook must never run unasked. Until then the project's
// written instructions reach the session as plain text (`project_instructions.ts`). The record of what was trusted lives in
// Faber's data, never in the project.
//
// Left out on purpose: a skill in a `.claude` below the working folder, and what a trusted script itself calls. After the
// yes, a branch switched under an open session is read by the CLI at once and asked about at the next start.
import type { Stats } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { codeOf } from '../lib/files.ts';
import { revision } from '../lib/ids.ts';
import { trim } from '../lib/text.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import type { Vendor } from '../shared/model.ts';
import type { ProjectSettingsState } from '../shared/projects.ts';
import { nativePath, sameFolder } from './project/git.ts';
import { digest, filesWithin } from './project_skills.ts';
import { linked, plain, startOf } from './tool_inventory.ts';

/** Single files and whole folders the first CLI reads, from the working folder up to the repository's root: text an AI follows
 * with tools already allowed, or programs the settings start. */
const CLAUDE = [
  '.claude/settings.json', '.claude/settings.local.json', '.claude/scheduled_tasks.json',
  '.claude/agents', '.claude/commands', '.claude/hooks', '.claude/output-styles', '.claude/skills', '.claude/workflows',
];
/** Codex's whole project folder, under the same ones. */
const CODEX = '.codex';
/** What Antigravity starts by itself: servers, hooks and plugins, and the whole of the other names it takes for `.agents`. The
 * project's skills in `.agents/skills` have a yes of their own (`project_skills.ts`). */
const AGENTS = ['.agents/mcp_config.json', '.agents/hooks.json', '.agents/skills.json', '.agents/hooks', '.agents/plugins', '.agent', '_agents', '_agent'];
/** And this one from the working folder and every folder above it, the drive's root included. */
const SERVERS = '.mcp.json';
/** A settings file is a few kilobytes; one past this is never trusted, nor a folder past its own limits. */
const FILE_BYTES = 1024 * 1024;
const TREE = { files: 400, bytes: 4 * 1024 * 1024 };
/** Marks a file of the main checkout seen from a separate copy of it (a worktree), which the CLI reads too. */
const MAIN = 'main:';
/** A worktree's `.git` file is one line. */
const POINTER_BYTES = 64 * 1024;

/** The files a folder holds, each with the hash of its contents; null when Faber cannot vouch for it. In order of name. */
export type Found = ReadonlyMap<string, string | null>;
/** What the person trusted for one project: each file and the hashes of the contents they trusted. */
export type Trusted = Readonly<Record<string, readonly string[]>>;

/** Nothing when nothing is there; null for what Faber cannot vouch for: a link, too much, unreadable. */
async function hashOf(path: string): Promise<string | null | undefined> {
  let own: Stats;
  try {
    own = await lstat(path);
  } catch (e) {
    return ['ENOENT', 'ENOTDIR'].includes(codeOf(e) ?? '') ? undefined : null;
  }
  try {
    // The project's own folder may be a link the person made; `.claude` may not.
    if (await linked(path, own)) return null;
    if (['.claude', '.agents'].includes(basename(dirname(path))) && (await plain(dirname(path))) === null) return null;
    // A separate copy of the project may turn line ends; the contents are the same.
    if (own.isDirectory()) {
      const files = await filesWithin(path, TREE);
      return files.length === 0 ? undefined : digest(files);
    }
    if (!own.isFile()) return null;
    const bytes = await startOf(path, FILE_BYTES);
    return bytes.length > FILE_BYTES ? null : digest([['', bytes]]);
  } catch {
    return null;
  }
}

const ancestors = (folder: string): string[] => {
  const out = [folder];
  for (let dir = dirname(folder); dir !== out.at(-1); dir = dirname(dir)) out.push(dir);
  return out;
};
/** The folders whose `.claude` the CLI reads for a session in `folder`: itself and the ones above, up to the repository's root,
 * or to the person's own folder outside a repository. Never the person's own, whose files are theirs. */
async function levels(folder: string, home: string | undefined): Promise<string[]> {
  const out: string[] = [];
  for (const dir of ancestors(folder)) {
    if (home !== undefined && sameFolder(dir, home)) break;
    out.push(dir);
    // A link is not taken for the root: the CLI may walk past it, and then loads what is above.
    if ((await plain(join(dir, '.git'))) !== null) break;
  }
  return out;
}

/** Another machine's, by its spelling alone. */
const away = (path: string): boolean => {
  const slashed = path.replaceAll('\\', '/');
  return slashed.startsWith('//') && !/^\/\/\?\/[^/]:/.test(slashed);
};
/** The main checkout of a separate copy, read from the copy's `.git` file; nothing for a plain checkout. The file is the
 * folder's word, so one that points at another machine is refused (null) before anything there is touched. */
async function mainCheckout(root: string): Promise<string | null | undefined> {
  const text = (await startOf(join(root, '.git'), POINTER_BYTES).catch(() => undefined))?.toString('utf8');
  if (!text?.startsWith('gitdir:')) return undefined;
  const git = ancestors(resolve(root, trim(text.slice('gitdir:'.length)))).find((dir) => basename(dir) === '.git');
  if (git === undefined || sameFolder(dirname(git), root)) return undefined;
  return away(git) && !away(root) ? null : dirname(git);
}

type Entries = [string, string | null][];
const sorted = (entries: Entries): Found => new Map(entries.sort(([a], [b]) => byteOrder(a, b)));

async function foundOf(folder: string, home: string | undefined, names: readonly string[]): Promise<Entries> {
  const out: Entries = [];
  const lookIn = async (prefix: string, dir: string): Promise<void> => {
    for (const name of names) {
      const hash = await hashOf(join(dir, name));
      if (hash !== undefined) out.push([`${prefix}${name}`, hash]);
    }
  };
  const all = await levels(resolve(folder), home);
  for (const [up, dir] of all.entries()) await lookIn('../'.repeat(up), dir);
  const root = all.at(-1);
  const main = root === undefined ? undefined : await mainCheckout(root);
  if (main === null) out.push([`${MAIN}.git`, null]);
  else if (main !== undefined) await lookIn(`${MAIN}${'../'.repeat(all.length - 1)}`, main);
  return out;
}
async function serversOf(folder: string): Promise<Entries> {
  const out: Entries = [];
  for (const [up, dir] of ancestors(resolve(folder)).entries()) {
    const hash = await hashOf(join(dir, SERVERS));
    if (hash !== undefined) out.push([`${'../'.repeat(up)}${SERVERS}`, hash]);
  }
  return out;
}

/** The CLI that loads the file. */
const reader = (name: string): Vendor => (name.endsWith(CODEX) ? 'codex' : AGENTS.some((own) => name.endsWith(own)) ? 'gemini' : 'claude');

/** Everything of this kind a session in the folder would load. `home` is the person's own folder. */
export const found = async (folder: string, home: string | undefined): Promise<Found> =>
  sorted([...(await foundOf(folder, home, [...CLAUDE, CODEX, ...AGENTS])), ...(await serversOf(folder))]);

/** What this CLI alone would load. */
export async function foundBy(vendor: Vendor, folder: string, home: string | undefined): Promise<Found> {
  if (vendor === 'codex') return sorted(await foundOf(folder, home, [CODEX]));
  if (vendor === 'gemini') return sorted(await foundOf(folder, home, AGENTS));
  return sorted([...(await foundOf(folder, home, CLAUDE)), ...(await serversOf(folder))]);
}

/** Every folder whose `.codex` a session here could load, as the names Codex keeps its own trust under. Naming them all is
 * needed: it asks each folder's trust apart, and may have kept a yes from before the files changed. */
export async function codexFolders(folder: string, home: string | undefined): Promise<string[]> {
  if (!isAbsolute(folder)) return [];
  const all = await levels(folder, home);
  const root = all.at(-1);
  const main = root === undefined ? undefined : await mainCheckout(root);
  const out = new Set<string>();
  for (const dir of main ? [...all, main] : all) {
    for (const path of [dir, await realpath(dir).catch(() => dir)]) {
      const name = nativePath(path);
      out.add(process.platform === 'win32' ? name.replaceAll('/', '\\').toLowerCase() : name);
    }
  }
  return [...out];
}

/** Every file present is one the person trusted with these contents. */
export const trusted = (files: Found, record: Trusted): boolean =>
  [...files].every(([name, hash]) => {
    // The main checkout's file is the one the person said yes to when the project is that checkout.
    const names = [name, name.startsWith(MAIN) ? name.slice(MAIN.length) : name];
    return hash !== null && names.some((one) => Object.hasOwn(record, one) && record[one]!.includes(hash));
  });

/** Whether one CLI's own files are there and all trusted. Nothing there is not a yes: a file that appears while the session is
 * open would come in with it. */
export function loads(files: Found, record: Trusted, vendor: Vendor): boolean {
  const own = new Map([...files].filter(([name]) => reader(name) === (vendor === 'local' ? 'claude' : vendor)));
  return own.size > 0 && trusted(own, record);
}

/** What the screen shows. A file that cannot be read cannot be trusted: there is no revision to send back. */
export function state(files: Found, record: Trusted): ProjectSettingsState {
  const known = files.size > 0 && [...files.values()].every((hash) => hash !== null);
  const listed = [...files].map(([name, hash]) => `${name}\0${hash}\n`).join('');
  return { files: [...files.keys()], trusted: trusted(files, record), revision: known ? revision(listed) : null };
}

/** The person's own folder. */
export const home = (): string | undefined => process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'] || homedir() || undefined;
