// Unpacks a tool's archive into a new folder. One entry that is a link, leaves its folder, has a name some system would change
// or is not the size it says refuses the whole archive, so what the digest then reads is all that was written.
import { mkdir, open, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import { Fail } from '../../shared/failure.ts';
import { sanitizeArchivePath } from '../../store/install.ts';
import { withoutLast } from '../project_skills/front.ts';
import { portableName, portablePath } from './names.ts';
import { checkFile } from './npm/file.ts';
import { tarEntries } from './unpack/tar.ts';
import { openZip, type Zip } from './unpack/zip.ts';

/** The most an archive may weigh, and the most one skill may hold once unpacked: a skill is text and a few small scripts. */
export const ARCHIVE_LIMIT = 64 * 1024 * 1024;
export const SKILL_LIMIT = 8 * 1024 * 1024;
const SKILL_FILES = 400;
/** A server is built JavaScript with its dependencies inside: chrome-devtools-mcp 1.11.0 is 370 files and 14 MB. */
export const SERVER_LIMIT = 64 * 1024 * 1024;
export const SERVER_FILES = 20_000;

async function boundedArchive(path: string): Promise<void> {
  if ((await stat(path)).size > ARCHIVE_LIMIT) throw new Error('The archive is too large');
}
/** A new file: never one that is there, nor what a link planted there leads to. */
async function writeNew(dest: string, path: string, body: Uint8Array): Promise<void> {
  const out = join(dest, sanitizeArchivePath(path));
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, body, { flag: 'wx' });
}
async function whole(pieces: AsyncIterable<Buffer>, size: number, wrong: string): Promise<Buffer> {
  const all: Buffer[] = [];
  let left = size;
  for await (const piece of pieces) {
    all.push(piece);
    if ((left -= piece.length) < 0) break;
  }
  if (left !== 0) throw new Error(wrong);
  return Buffer.concat(all);
}

/** The parts of a ZIP entry's name below its first folder. Windows takes a backslash for a separator too. */
function insideTop(name: string): string[] {
  const parts = name.split(process.platform === 'win32' ? /[\\/]/ : '/');
  if (name === '' || name.includes('\0') || parts[0] === '' || (process.platform === 'win32' && /^[A-Za-z]:/.test(name)) || parts.includes('..')) throw new Error(`Unsafe path in the archive: ${name}`);
  return parts.filter((part) => part !== '' && part !== '.').slice(1);
}

/** Copies the files under `<top>/<path>/` of a GitHub archive into `dest`. */
export async function extractSkill(archive: string, path: string, dest: string): Promise<void> {
  await boundedArchive(archive);
  const prefix = path.split('/').filter((part) => part !== '');
  const zip = await openZip(archive);
  // Windows ignores case: two names that differ only by it would land on one file.
  const seen = new Set<string>();
  let [files, bytes] = [0, 0];
  try {
    await mkdir(dest, { recursive: true });
    for (const [i, entry] of zip.entries.entries()) {
      // Most of a repository is not the skill, and nothing is read for those.
      if (i % 500 === 499) await breathe();
      const inside = insideTop(entry.name);
      if (!prefix.every((part, i) => inside[i] === part)) continue;
      const parts = inside.slice(prefix.length);
      if (entry.folder || parts.length === 0) continue;
      if (entry.link) throw new Error(`A link in the skill: ${entry.name}`);
      if (!parts.every(portableName)) throw new Error(`A name no system can hold the same way: ${entry.name}`);
      const rel = parts.join('/');
      if (seen.has(rel.toLowerCase())) throw new Error(`Two files differ only by case: ${entry.name}`);
      seen.add(rel.toLowerCase());
      files += 1;
      bytes += entry.size;
      if (files > SKILL_FILES || bytes > SKILL_LIMIT) throw new Error('The skill is larger than a skill may be');
      await writeNew(dest, rel, await whole(zip.pieces(entry), entry.size, `${entry.name} is not the size the archive says`));
    }
  } finally {
    await zip.close();
  }
  if (files === 0) throw new Error(`${prefix.join('/')} is not in the archive`);
}

/** What a server may still hold, over all its packages. */
export interface Budget {
  files: number;
  bytes: number;
}
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const badTree = (): Fail => new Fail('error.tools.tree');

/** Copies the files of an npm package (`.tgz`) into `dest`. Its one top folder is `package`, or any portable name for a package
 * of a pinned tree. */
export async function extractPackage(archive: string, dest: string, { budget = { files: 0, bytes: 0 }, pinnedTree = false }: { budget?: Budget; pinnedTree?: boolean } = {}): Promise<void> {
  await boundedArchive(archive);
  await mkdir(dest, { recursive: true });
  // A tar may hold one name twice, the second over the first; Windows also ignores case.
  const seen = new Set<string>();
  let top: string | undefined;
  for await (const entry of tarEntries(archive, SERVER_LIMIT + SERVER_LIMIT / 4)) {
    let path: string;
    try {
      path = utf8.decode(entry.raw);
    } catch {
      throw badTree();
    }
    if (entry.kind === 'folder') path = path.replace(/\/$/, '');
    if (!portablePath(path)) throw new Error(`A name no system can hold the same way: ${JSON.stringify(path)}`);
    const [root, ...parts] = path.split('/');
    if (!pinnedTree && root !== 'package') throw new Error(`Outside the package: ${path}`);
    if ((top ??= root) !== root) throw badTree();
    if ((budget.files += 1) > SERVER_FILES) throw new Fail('error.tools.size');
    if (entry.kind === 'folder' || parts.length === 0) continue;
    if (entry.kind !== 'file') throw new Error(`Not a plain file in the package: ${path}`);
    const rel = parts.join('/');
    if (seen.has(rel.toLowerCase())) throw new Error(`A name twice in the package: ${path}`);
    seen.add(rel.toLowerCase());
    if ((budget.bytes += entry.size) > SERVER_LIMIT) throw new Fail('error.tools.size');
    const body = await whole(entry.pieces(), entry.size, `${path} is not the size the package says`);
    checkFile(rel, body);
    await writeNew(dest, rel, body);
  }
  if (top === undefined) throw new Error('The package is empty');
}

/** The most the files of one release or model archive may hold together. */
export const RELEASE_LIMIT = 400 * 1024 * 1024;
const RELEASE_FILES = 20_000;
/** Writes `pieces` to a new file and answers how many bytes came. */
async function writePieces(path: string, pieces: AsyncIterable<Buffer>, size: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const file = await open(path, 'wx');
  let left = size;
  try {
    for await (const piece of pieces) {
      if ((left -= piece.length) < 0) break;
      await file.writeFile(piece);
    }
  } finally {
    await file.close();
  }
  if (left !== 0) throw new Fail('error.tools.digest');
}
/** The names of a release's archive, each portable and only once, and the room their files take. */
function admission(): (path: string, link: boolean, bytes: number) => void {
  const names = new Set<string>();
  let left = RELEASE_LIMIT;
  return (path, wrong, bytes) => {
    if (wrong || !portablePath(path) || names.has(path.toLowerCase())) throw new Fail('error.tools.digest');
    names.add(path.toLowerCase());
    if ((left -= bytes) < 0) throw new Fail('error.tools.size');
  };
}

/** Unpacks a release's ZIP, whose digest was checked before. */
export async function unpackZip(archive: string, dest: string): Promise<void> {
  const zip: Zip = await openZip(archive);
  try {
    if (zip.entries.length > RELEASE_FILES) throw new Fail('error.tools.size');
    const admit = admission();
    for (const entry of zip.entries) {
      const path = withoutLast(entry.name, '/');
      admit(path, entry.link, entry.size);
      if (entry.folder) await mkdir(join(dest, path), { recursive: true });
      else await writePieces(join(dest, path), zip.pieces(entry), entry.size);
    }
  } finally {
    await zip.close();
  }
}
/** The same for a tar.gz. */
export async function unpackTar(archive: string, dest: string): Promise<void> {
  const admit = admission();
  let count = 0;
  for await (const entry of tarEntries(archive, Number.POSITIVE_INFINITY)) {
    const path = withoutLast(entry.raw.toString('utf8'), '/');
    admit(path, entry.kind === 'other' || ++count > RELEASE_FILES, entry.kind === 'file' ? entry.size : 0);
    if (entry.kind === 'folder') await mkdir(join(dest, path), { recursive: true });
    else await writePieces(join(dest, path), entry.pieces(), entry.size);
  }
}
