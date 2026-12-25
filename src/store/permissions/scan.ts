// Whether a folder is what it looks like: no file with a second name outside it, no link where a rule lives. Path rules
// cannot protect a hard link that was already there, so an incomplete scan grants nothing.
import type { Dirent } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { NativeError, unlinked } from '../../native/index.ts';
import { canonicalizeLater } from './disk.ts';
import { localLinks } from './links.ts';
import { WINDOWS, join } from './path.ts';

/** What the check for linked files does with one entry of the Store.
 * - `check`: a linked file, a link or a junction refuses the command.
 * - `checkFiles`: in a working copy, the person's own files, where links and junctions are ordinary. Only a linked file refuses.
 * - `copy`: a working copy, which may be a link to a folder on another drive. The place it leads to is denied and checked too.
 * - `evidence`: one piece of evidence, which may be a link as well: only the place a link leads to is denied.
 * - `skip`: not looked at. The path rule still denies it. */
export type Look = 'check' | 'checkFiles' | 'copy' | 'evidence' | 'skip';

/** The parts of `tools` that hold downloaded files, linked to each other by design. Each launch checks their digests; a
 * second name an unsandboxed program planted in a project before could still change one while a session uses it. The records
 * beside them (where a tool lives, what is on) are checked like the rest of the Store. */
const CATALOG_FILES: readonly string[] = ['kits', 'plugin', 'plugins', 'servers', 'runtimes', 'runtime-pins', 'disabled'];
/** What a CLI, git or a package manager obeys at the top of a working copy. */
const COPY_RULES: ReadonlySet<string> = new Set([
  '.git', '.claude', '.codex', '.agents', '.agent', '_agents', '_agent', '.gemini', '.faber', '.cargo', '.mcp.json', 'claude.md', 'claude.local.md',
  'agents.md', 'agents.override.md', 'gemini.md', '.npmrc', '.yarnrc', '.yarnrc.yml', 'bunfig.toml', 'pnpm-workspace.yaml',
]);

/** A long-used Store holds hundreds of thousands of files, nearly all of them project files in working copies, pages of old
 * tool output (which refuse a linked file when read) and catalog downloads. Looking at each one refused every approved
 * command, so only what holds a say is looked at, and any folder not named here. */
export function look(names: readonly string[]): Look {
  const [top, folder = '', name = '', below = ''] = names.map((part) => part.toLowerCase());
  const count = names.length;
  if (count < 2) return 'check';
  if (top === 'child-transcripts') return 'skip';
  // Evidence that agents and people leave there. Faber only counts its size.
  if (top === 'reports') return count === 2 ? 'evidence' : 'skip';
  if (top === 'tools' && count > 2) {
    // Snapshots being built and folders being thrown away, and the old place of tools moved to another drive.
    if (CATALOG_FILES.includes(folder) || folder === 'forgotten' || ['.kit-staging-', '.staging-', '.trash-'].some((start) => folder.startsWith(start))) return 'skip';
    // A tool put aside keeps its record beside its files.
    if (['removed', 'replacements'].includes(folder) && count > 3 && below !== 'state.json') return 'skip';
  }
  if (top === 'storage-move' && count > 2 && (folder === 'old' || folder === 'held' || folder.startsWith('.removing-'))) return 'skip';
  if (top !== 'copies') return 'check';
  if (count === 2) return 'copy';
  // Check logs and evidence, not rules.
  if (name === '.faber' && ['verify', 'tmp'].includes(below)) return 'skip';
  return COPY_RULES.has(name) ? 'checkFiles' : 'skip';
}

/** A link inside the Store: its names from the Store down, and its real place. */
interface Linked {
  names: string[];
  place: string;
}
interface Scan {
  /** How many entries may be looked at. */
  left: number;
  look: (names: readonly string[]) => Look;
  linked: Linked[];
  inspect: (path: string, names: readonly string[]) => void;
}
const MAX_ENTRIES = 100_000;
/** Whether a name reached this program whole. Windows allows half a character in one, which Node replaces: nothing is found
 * under what it hands over, and the file or link there would count as gone. */
export const readable = (name: string): boolean => !name.includes('\ufffd') && name.isWellFormed();
const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** The real places of the working copies and evidence that are links (the path rule must deny those as well), or null when
 * the Store is not what it looks like. */
export async function unlinkedStore(data: string): Promise<string[] | null> {
  const linked: Linked[] = [];
  if (!(await scan(data, { left: MAX_ENTRIES, look, linked, inspect: () => {} }))) return null;
  for (const { names, place } of linked) {
    if (!(await scan(place, { left: MAX_ENTRIES, look: (below) => look([...names, ...below]), linked: [], inspect: () => {} }))) return null;
  }
  return linked.map(({ place }) => place);
}
/** Whether nothing in the folder is linked. `inspect` sees every entry. */
export const unlinkedTree = (data: string, left: number, inspect: Scan['inspect']): Promise<boolean> =>
  scan(data, { left, look: () => 'check', linked: [], inspect });

async function scan(data: string, how: Scan): Promise<boolean> {
  const pending: { path: string; names: string[] }[] = [{ path: data, names: [] }];
  const files: string[] = [];
  for (let dir = pending.pop(); dir; dir = pending.pop()) {
    let entries: Dirent[];
    try {
      entries = await readdir(dir.path, { withFileTypes: true });
    } catch (error) {
      // Gone since it was listed: Faber and the webview replace their files at any moment.
      if (missing(error) && dir.names.length) continue;
      return false;
    }
    for (const entry of entries) {
      const names = [...dir.names, entry.name];
      const path = join(dir.path, entry.name);
      const kind = how.look(names);
      if (kind === 'skip') continue;
      if (how.left-- === 0 || !readable(entry.name)) return false;
      // On Windows, Node says so of anything that is not plainly there: links, junctions, files kept in a cloud.
      if (entry.isSymbolicLink()) {
        if (kind === 'checkFiles') continue;
        if (kind === 'check' || !(await follow(path, names, kind, how.linked))) return false;
        continue;
      }
      if (kind === 'evidence') continue;
      how.inspect(path, names);
      if (entry.isDirectory()) pending.push({ path, names });
      else files.push(path);
    }
  }
  return alone(files);
}
async function follow(path: string, names: string[], kind: Look, linked: Linked[]): Promise<boolean> {
  // A share that does not answer would hold the conversation; its Stop too.
  if (WINDOWS && !localLinks(path)) return false;
  const found = await canonicalizeLater(path);
  // Evidence that is gone matters to nothing. A copy could be put there later, so it refuses.
  if (!found.ok) return found.why === 'missing' && kind === 'evidence';
  // The profile reads these as patterns, which would not deny the place itself.
  if (/[*[\]{}]/.test(found.value) || !found.value.isWellFormed()) return false;
  linked.push({ names, place: found.value });
  return true;
}

/** Whether each file has a single name. Windows answers that only by opening the file, about a quarter of a millisecond
 * each: one after the other, a long-used Store took two seconds for every approved command. */
async function alone(files: readonly string[]): Promise<boolean> {
  let next = 0;
  let ok = true;
  const work = async (): Promise<void> => {
    while (ok && next < files.length) {
      const path = files[next++] ?? '';
      const one = await unlinked(path).catch((error: unknown) => error instanceof NativeError && error.code === 'NotFound');
      if (!one) ok = false;
    }
  };
  await Promise.all(Array.from({ length: 32 }, work));
  return ok;
}
