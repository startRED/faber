// The folders work happens in: which are refused, how the chosen one is spelled, and Faber's scratch folder inside it.
import { readdir, rmdir, unlink, mkdir } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { NativeError, openMemoryDirectory, type MemoryDirectory } from '../../native/index.ts';
import { canonicalizeLater, linkStat, literally, realOf, realOr } from './disk.ts';
import { target } from './links.ts';
import { WINDOWS, ancestors, join, parent } from './path.ts';
import { administrativeShare, credentialFolder, environment, insideAny, normal, relocatedCredentials } from './places.ts';
import { sameAscii } from './text.ts';

const VERBATIM = '\\\\?\\';

/** Canonical local roots reuse the file policy's network-link and credential guards. */
export function workingRoot(root: string): string | null {
  const path = target(root, '.', false, false);
  return WINDOWS && path?.startsWith(VERBATIM) ? path.slice(VERBATIM.length) : path;
}

const variables = (names: readonly string[]): string[] => names.flatMap((name) => environment(name) ?? []);

/** Broad personal/system roots are permitted only when the person keeps command approvals on. */
export function unattendedRoot(root: string): string | null {
  const path = workingRoot(root);
  if (path === null) return null;
  const home = environment(WINDOWS ? 'USERPROFILE' : 'HOME');
  const system = variables(['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'APPDATA', 'LOCALAPPDATA']);
  if (WINDOWS && home !== null) system.push(join(home, 'AppData'));
  return sensitiveRoot(path, home, system) ? null : path;
}
/** A drive, the person's own folder, or anything in the system's places. */
export function sensitiveRoot(root: string, home: string | null, system: readonly string[]): boolean {
  const short = (path: string): string => {
    let at = 0;
    while (path.startsWith(VERBATIM, at)) at += VERBATIM.length;
    return path.slice(at);
  };
  const same = (a: string, b: string): boolean => (WINDOWS ? sameAscii(short(a), short(b)) : a === b);
  if (parent(root) === null || (home !== null && same(root, realOr(home)))) return true;
  const above = ancestors(root);
  return system.map(realOr).some((dir) => above.some((folder) => same(folder, dir)));
}

/** A working folder Faber refuses with a calm message even in full access (R124): the Windows folder, Program Files, a
 * credential folder or any folder inside one, and any administrative share (`C$`) of any host. A drive root and the home
 * folder stay allowed, as R121 says. See `checkedFolder`. */
export const forbiddenFolder = async (root: string): Promise<boolean> => (await checkedFolder(root)) === null;

/** The folder to work in, or null when it is refused. Callers start the CLI in the returned path, so what is used is what was
 * checked.
 *
 * The folder is resolved first (links, junctions, short names and verbatim prefixes all end up as the real path) and judged
 * in one normal form, both as written and as resolved. A folder that cannot be resolved for a reason other than being absent
 * is refused; an absent one is judged by its name and returned as written (nothing can run in it, and the check is made again
 * when a turn starts). A network path to an administrative share is refused whatever the host is called, because aliases such
 * as the PC's LAN address cannot all be recognised. */
export async function checkedFolder(root: string): Promise<string | null> {
  // Refused by its name alone, before the resolution below asks the network: a host that does not answer held the check
  // (and the screen waiting on it) for about ten seconds per path.
  if (administrativeShare(normal(root))) return null;
  const real = await canonicalizeLater(root);
  if (!real.ok && real.why === 'failed') return null;
  // Each place is judged under the name it is written with and the real one it resolves to.
  const spellings = async (path: string): Promise<string[]> => {
    const found = await canonicalizeLater(path);
    return [normal(path), ...(found.ok ? [normal(found.value)] : [])];
  };
  const system = WINDOWS ? variables(['SystemRoot', 'windir', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432']) : [];
  const moved = relocatedCredentials(environment).flatMap(([path, file]) => (file ? [] : [path]));
  const closed = (await Promise.all([...system, ...moved].map(spellings))).flat();
  const refused = [normal(root), ...(real.ok ? [normal(real.value)] : [])].some(
    (path) => path.split('/').some(credentialFolder) || insideAny(path, closed) || administrativeShare(path),
  );
  if (refused) return null;
  return real.ok ? launched(real.value) : root;
}

/** The spelling the CLI is launched in: the resolved path without the `\\?\` prefix `canonicalize` adds on Windows (the CLIs
 * and their tools do not all accept it). Stripping can change what a name means (`safe.` becomes `safe`, `CON` a device), so
 * the stripped spelling is resolved again and used only if it names the very folder that was checked; otherwise the verbatim
 * form, which Windows takes literally, is kept. A spelling that was not checked is never launched. */
export function launched(real: string): string {
  let stripped = real;
  if (real.startsWith(`${VERBATIM}UNC\\`)) stripped = `\\\\${real.slice(8)}`;
  else if (/^\\\\\?\\[^]:/.test(real)) stripped = real.slice(VERBATIM.length);
  return stripped !== real && realOf(stripped) === real ? stripped : real;
}

const SCRATCH = '.faber/tmp';
/** Makes the folder for an AI's temporary files, through folders whose names cannot be swapped meanwhile. */
export async function prepareTmp(root: string): Promise<boolean> {
  if (!WINDOWS) {
    const path = target(root, SCRATCH, true, true);
    return path !== null && mkdir(path, { recursive: true }).then(() => true, () => false);
  }
  const real = target(root, '.', false, false);
  if (real === null) return false;
  const base = launched(real);
  let folder: MemoryDirectory;
  try {
    folder = await openMemoryDirectory(base);
  } catch {
    return false;
  }
  try {
    return await scratchIn(folder, base);
  } finally {
    folder.close();
  }
}
/** What went wrong, or null once the folder is open (and closed again). */
const tried = async (open: Promise<MemoryDirectory>): Promise<string | null> => {
  try {
    (await open).close();
    return null;
  } catch (error) {
    return error instanceof NativeError ? error.code : 'Other';
  }
};
async function scratchIn(folder: MemoryDirectory, base: string): Promise<boolean> {
  const there = await tried(folder.under(SCRATCH));
  if (there !== 'NotFound') return there === null;
  if (target(base, SCRATCH, true, true) === null) {
    // Another command creating the same folder can fail this check for a moment; what it made, opened through the checked
    // root (no links), counts.
    for (let left = 8; left > 0; left--) {
      if ((await tried(folder.under(SCRATCH))) === null) return true;
      await sleep(2);
    }
    return false;
  }
  // Keep the existing root in place and create only through physical, checked parents.
  for (let left = 2; left > 0; left--) {
    const made = await tried(openMemoryDirectory(join(base, SCRATCH), { create: true }));
    // Concurrent commands can create each of the two missing components first.
    if (made !== 'AlreadyExists') return made === null;
  }
  return (await tried(folder.under(SCRATCH))) === null;
}

/** Only Faber's scratch temporary directory is disposable. Never follow a substituted link during cleanup. */
export async function cleanTmp(root: string): Promise<void> {
  const path = join(root, SCRATCH);
  const plain = [join(root, '.faber'), path].every((folder) => {
    const own = linkStat(folder);
    return own.ok && !own.value.isSymbolicLink();
  });
  if (plain && target(root, SCRATCH, true, true) !== null) await removeTree(path).catch(() => {});
}
/** Deletes a folder and what is in it. Any link goes by itself: Node's own `rm` takes a mounted drive for a plain folder and
 * would empty it. */
async function removeTree(path: string): Promise<void> {
  const dir = literally(path);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const inner = join(dir, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) await removeTree(inner);
    else await unlink(inner).catch(() => rmdir(inner));
  }
  await rmdir(dir);
}
