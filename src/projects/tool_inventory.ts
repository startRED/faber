// Bounded, read-only discovery of skill folders and plugin installation manifests, never CLI configuration or credentials.
import { lstat, open, opendir, realpath, stat } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { RUNNABLE } from '../core/model.ts';
import type { Clock } from '../lib/clock.ts';
import { missing } from '../lib/files.ts';
import { byteLength, withoutLast } from '../lib/text.ts';
import { byteOrder, list, map, opt, req, str, struct, u64 } from '../shared/codec/codec.ts';
import { decode } from '../shared/codec/json.ts';
import type { Vendor } from '../shared/model.ts';
import type { ToolInventoryIssue, ToolInventoryList, ToolInventoryRow } from '../shared/projects.ts';
import { forbiddenFolder } from '../store/permissions.ts';
import { pathWithin } from './project/git.ts';
import { leadsAway } from './project/lease.ts';

/** Whether a name is a link: a symbolic one, a junction or a folder where another volume is mounted. */
export const linked = async (path: string, own: Stats): Promise<boolean> =>
  own.isSymbolicLink() || (own.isDirectory() && leadsAway(own, await stat(path)));
/** The same for a name that may be absent or unreadable: null then. */
export const plain = async (path: string): Promise<Stats | null> => {
  try {
    const own = await lstat(path);
    return (await linked(path, own)) ? null : own;
  } catch {
    return null;
  }
};
export const plainFolder = async (path: string): Promise<boolean> => (await plain(path))?.isDirectory() === true;
export const plainFile = async (path: string): Promise<boolean> => (await plain(path))?.isFile() === true;

/** A place under a folder that Faber does not read: a link, or a name that leaves it. */
export class Refused extends Error {}

/** Checks every part: a junction inside an otherwise safe root must never reach another CLI's setup. Answers null when it is
 * not there and throws `Refused` or the system's error for the rest. */
export async function scoped(root: string, relative: string): Promise<string | null> {
  const parts = relative.split(/[\\/]/).filter((part) => part !== '' && part !== '.');
  if (isAbsolute(relative) || parts.some((part) => part === '..' || part.includes(':'))) throw new Refused();
  try {
    const top = await realpath(root);
    let path = top;
    for (const part of parts) {
      path = join(path, part);
      if (await linked(path, await lstat(path))) throw new Refused();
    }
    const real = await realpath(path);
    if (!pathWithin(real, top)) throw new Refused();
    return real;
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

/** At most `limit` bytes of a file and one more, which says there was more. */
export async function startOf(path: string, limit: number): Promise<Buffer> {
  const file = await open(path, 'r');
  try {
    const pieces: Buffer[] = [];
    let size = 0;
    for (;;) {
      const piece = Buffer.allocUnsafe(Math.min(64 * 1024, limit + 1 - size));
      const { bytesRead } = piece.length === 0 ? { bytesRead: 0 } : await file.read(piece, 0, piece.length);
      if (bytesRead === 0) return Buffer.concat(pieces, size);
      pieces.push(piece.subarray(0, bytesRead));
      size += bytesRead;
    }
  } finally {
    await file.close();
  }
}

// ---- What is installed, as the files say ----

const LIMIT = 256;
const MANIFEST_LIMIT = 1024 * 1024;
const READ_WITHIN = 2_000;
const DEEPEST = 3;
type Source = ToolInventoryIssue['source'];
type Kind = ToolInventoryIssue['kind'];
type List = ToolInventoryList;

const issue = (list: List, source: Source, kind: Kind, reason: ToolInventoryIssue['reason']): void => {
  if (!list.issues.some((one) => one.source === source && one.kind === kind && one.reason === reason)) list.issues.push({ source, kind, reason });
};
// eslint-disable-next-line no-control-regex
const plainName = (name: string): boolean => name !== '' && byteLength(name) <= 256 && !/[\0-\x1f\x7f-\x9f]/.test(name);
/** Whether a place under a folder is a file; `Refused` or the system's word when it cannot be told. */
const isFileUnder = async (folder: string, name: string): Promise<boolean> => {
  const path = await scoped(folder, name);
  return path !== null && (await stat(path)).isFile();
};

/** The skill folders under one root, by name: no skill body is read. */
async function skills(list: List, root: string, relative: string, source: Source): Promise<void> {
  const unread = (): void => issue(list, source, 'skill', 'unreadable');
  const claude = list.vendor === 'claude';
  let top: string | null;
  try {
    top = await scoped(root, relative);
  } catch {
    return unread();
  }
  if (top === null) return;
  const pending: [string, number][] = [[top, 0]];
  let visited = 0;
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [folder, depth] = next;
    try {
      for await (const { name } of await opendir(folder)) {
        if (++visited > LIMIT) return issue(list, source, 'skill', 'limited');
        const path = join(folder, name);
        const own = await lstat(path).catch(() => undefined);
        if (!own) unread();
        if (!own || !plainName(name) || name.startsWith('.')) continue;
        if (await linked(path, own).catch(() => true)) {
          // A person's link is named and never followed; one inside a project is not even that.
          if (source === 'user') list.rows.push({ name, kind: 'skill', source, location: path, linked: true });
          else unread();
          continue;
        }
        if (!own.isDirectory()) continue;
        const manifest = await isFileUnder(path, 'SKILL.md').catch(() => undefined);
        const plugin = claude && (await isFileUnder(path, '.claude-plugin/plugin.json').catch(() => false));
        if (manifest || plugin) list.rows.push({ name, kind: plugin ? 'plugin' : 'skill', source, location: path });
        else if (manifest === undefined) unread();
        else if (list.vendor === 'codex' && depth < DEEPEST) pending.push([path, depth + 1]);
        else if (list.vendor === 'codex') issue(list, source, 'skill', 'limited');
      }
    } catch {
      unread();
    }
  }
}

interface PluginInstall {
  readonly scope: string;
  readonly projectPath?: string | null;
}
const pluginManifest = struct<{ version: number; plugins: Partial<Record<string, PluginInstall[]>> }>({
  version: req(u64),
  plugins: req(map(list(struct<PluginInstall>({ scope: req(str), projectPath: opt(str) })))),
});
/** The path in a manifest is untrusted, and following a network one could reach a server: only the spelling is compared. */
async function sameProject(root: string, installed: string): Promise<boolean> {
  const spelling = (path: string): string => {
    const plainPath = withoutLast(path.replaceAll('\\', '/').replace(/^\/\/\?\//, ''), '/');
    return process.platform === 'win32' ? plainPath.toLowerCase() : plainPath;
  };
  return [root, await realpath(root).catch(() => root)].some((one) => spelling(one) === spelling(installed));
}
async function plugins(list: List, home: string, project: string | undefined): Promise<void> {
  let manifest;
  try {
    const path = await scoped(home, '.claude/plugins/installed_plugins.json');
    if (path === null) return;
    const bytes = (await lstat(path)).isFile() ? await startOf(path, MANIFEST_LIMIT) : undefined;
    if (!bytes || bytes.length > MANIFEST_LIMIT) throw new Refused();
    manifest = decode(pluginManifest, new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
    if (manifest.version !== 2) throw new Refused();
  } catch {
    return issue(list, 'user', 'plugin', 'unreadable');
  }
  let seen = 0;
  for (const [name, installs = []] of Object.entries(manifest.plugins).sort(([a], [b]) => byteOrder(a, b))) {
    if (seen === LIMIT || installs.length > LIMIT - seen) return issue(list, 'user', 'plugin', 'limited');
    seen += Math.max(1, installs.length);
    if (!plainName(name)) continue;
    for (const { scope, projectPath } of installs) {
      const here = (scope === 'project' || scope === 'local') && project !== undefined && projectPath != null && (await sameProject(project, projectPath));
      if (scope === 'user' || here) list.rows.push({ name, kind: 'plugin', source: here ? 'project' : 'user', location: 'pluginRecord' });
    }
  }
}

/** What the person or a project installed for one CLI, outside Faber. It says what the files show, not what a CLI loaded: what
 * is on, inherited folders and what a start adds stay unknown, and are said to be. */
export async function nativeInventory(vendor: Vendor, home: string | undefined, project: string | undefined): Promise<ToolInventoryList> {
  const out: List = { vendor, rows: [], issues: [] };
  const byClaude = vendor === 'claude' || vendor === 'local';
  // The model on this PC runs in Claude Code.
  const reading: List = { ...out, vendor: byClaude ? 'claude' : vendor };
  const roots = byClaude ? ['.claude/skills'] : vendor === 'codex' ? ['.agents/skills', '.codex/skills'] : [];
  if (home === undefined) {
    issue(out, 'user', 'skill', 'unavailable');
    issue(out, 'user', 'plugin', 'unavailable');
  } else {
    for (const root of roots) await skills(reading, home, root, 'user');
    if (byClaude) await plugins(reading, home, project);
  }
  if (project !== undefined) {
    const real = (path: string): Promise<string | undefined> => realpath(path).catch(() => undefined);
    if ((home === undefined ? undefined : await real(home)) === (await real(project)) || (await forbiddenFolder(project))) issue(out, 'project', 'skill', 'unreadable');
    else for (const root of roots.filter((one) => one !== '.codex/skills')) await skills(reading, project, root, 'project');
  }
  issue(out, 'user', 'skill', 'unsupported');
  if (project !== undefined) issue(out, 'project', 'skill', 'unsupported');
  issue(out, 'user', 'plugin', 'unsupported');
  if (vendor === 'codex' && project !== undefined) issue(out, 'project', 'plugin', 'unsupported');
  return out;
}

const order = (a: ToolInventoryRow, b: ToolInventoryRow): number => byteOrder(a.source, b.source) || byteOrder(a.kind, b.kind) || byteOrder(a.name, b.name);
/** Every CLI's list: Faber's own installed tools, then what the files show. */
export async function inventory(catalog: readonly ToolInventoryRow[], home: string | undefined, project: string | undefined): Promise<ToolInventoryList[]> {
  return Promise.all(RUNNABLE.map(async (vendor) => {
    const { rows, issues } = await nativeInventory(vendor, home, project);
    const all = [...rows, ...catalog].sort(order);
    return { vendor, issues, rows: all.filter((row, i) => i === 0 || order(all[i - 1]!, row) !== 0 || all[i - 1]!.location !== row.location) };
  }));
}

const unavailable = (project: boolean): ToolInventoryList[] => RUNNABLE.map((vendor) => {
  const out: List = { vendor, rows: [], issues: [] };
  for (const source of project ? (['user', 'project'] as const) : (['user'] as const)) for (const kind of ['skill', 'plugin'] as const) issue(out, source, kind, 'unavailable');
  return out;
});
/** One reading at a time and two seconds of patience: a slow disk neither holds the window nor collects one stuck reading for
 * each try. The place stays taken until the reading really ends. */
export function patientReader(clock: Pick<Clock, 'after'>): (project: boolean, read: () => Promise<ToolInventoryList[]>) => Promise<ToolInventoryList[]> {
  let taken = false;
  return async (project, read) => {
    if (taken) return unavailable(project);
    taken = true;
    const work = read().finally(() => void (taken = false));
    let cancel = (): void => {};
    const late = new Promise<ToolInventoryList[]>((done) => void (cancel = clock.after(READ_WITHIN, () => done(unavailable(project)))));
    try {
      return await Promise.race([work, late]);
    } finally {
      cancel();
    }
  };
}
