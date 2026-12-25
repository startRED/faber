// Whether an installed runtime is, file by file, what the catalog pins. A whole check reads every byte; the next ones only see
// that nothing changed since.
import { createHash } from 'node:crypto';
import { lstat, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { setImmediate as breathe } from 'node:timers/promises';
import { revision } from '../../../lib/ids.ts';
import { encode } from '../../../shared/codec/json.ts';
import { toolItem } from '../../../shared/codec/projects.ts';
import type { ToolItem } from '../../../shared/projects.ts';
import { get as lockText } from '../../runtime-locks/locks.ts';
import { isComputer } from '../kits/store.ts';
import { isPin, portablePath } from '../names.ts';
import { tarEntries } from '../unpack/tar.ts';
import { openZip } from '../unpack/zip.ts';
import { type Bundle, bundleOf, launchFiles, type Platform, platformOf, wheelFiles } from './bundles.ts';
import { interpreterState } from './interpreter.ts';
import { addEntry, Damaged, each, ENV_LIMIT, failureOf, fileIs, inByteOrder, type Integrity, integrityOf, pathsOf, stampOf, textIs, treeDigest } from './walk.ts';
import { commandOf, instructionsOf } from './words.ts';

export const SITE = process.platform === 'win32' ? '.venv/Lib/site-packages' : '.venv/lib/python3.12/site-packages';
/** Written into the environment that controls the computer: its server starts a second interpreter without `-B`, and bytecode
 * beside the checked files would read as damage. */
export const NO_BYTECODE = ['faber-no-bytecode.pth', 'import sys; sys.dont_write_bytecode = True\n'] as const;
export const ANTLR = { archive: 'library/antlr4.tar.gz', folder: 'library/antlr4' } as const;
/** The folder an asset that is an archive is unpacked into. */
export const unpackedAt = ({ path }: { path: string }): string | undefined => (path === ANTLR.archive ? ANTLR.folder : path.endsWith('.zip') ? path.slice(0, -'.zip'.length) : undefined);

/** Whether a runtime's folder holds nothing beside what it should. */
export async function onlyItsOwn(folder: string, item: ToolItem): Promise<boolean> {
  const { runtime } = item;
  if (!runtime) return false;
  const bundle = bundleOf(item);
  const files = new Set(['source', 'instructions/SKILL.md']);
  const trees: string[] = [];
  if (runtime.kind === 'python') {
    for (const name of ['requirements.txt', 'interpreter.json', 'run.py', ...(isComputer(item) ? ['guard.py'] : [])]) files.add(name);
    trees.push('.venv');
  } else if (!bundle?.unpack) files.add(runtime.command);
  for (const asset of bundle?.assets ?? []) {
    files.add(asset.path);
    const unpacked = unpackedAt(asset);
    if (unpacked !== undefined) trees.push(unpacked);
  }
  if (bundle?.unpack) trees.push('payload');
  const ways = [...files, ...trees];
  const allowed = (rel: string, kind: string): boolean =>
    files.has(rel) || trees.some((tree) => rel === tree || rel.startsWith(`${tree}/`)) || (kind === 'folder' && ways.some((way) => way.startsWith(`${rel}/`)));
  return (await pathsOf(folder)).every(({ rel, kind }) => rel === '' || allowed(rel, kind));
}

/** Whether a folder is exactly what a ZIP unpacks to. */
export async function isUnpackedZip(archive: string, folder: string): Promise<boolean> {
  const zip = await openZip(archive);
  const hash = createHash('sha256');
  try {
    for (const entry of await inByteOrder(zip.entries.filter(({ name }) => !name.endsWith('/')), ({ name }) => name)) await addEntry(hash, entry.name, entry.size, zip.pieces(entry));
  } finally {
    await zip.close();
  }
  return hash.digest('hex') === (await treeDigest(folder));
}
async function isUnpackedTar(archive: string, folder: string): Promise<boolean> {
  const expected = new Map<string, readonly [string, number]>();
  for await (const entry of tarEntries(archive, Number.POSITIVE_INFINITY)) {
    if (entry.kind === 'folder') continue;
    const rel = entry.raw.toString('utf8');
    if (entry.kind !== 'file' || !portablePath(rel)) return false;
    const hash = createHash('sha256');
    for await (const piece of entry.pieces()) hash.update(piece);
    expected.set(rel, [hash.digest('hex'), entry.size]);
  }
  if ((await pathsOf(folder)).filter(({ kind }) => kind === 'file').length !== expected.size) return false;
  for (const [rel, [digest, size]] of expected) if (!(await fileIs(join(folder, rel), digest, size))) return false;
  return true;
}
/** So many names are looked at before the engine answers others. */
const NAMES = 500;
/** What an installer writes beside the files of a package. */
const GENERATED = /\.dist-info\/(?:RECORD|INSTALLER|REQUESTED|direct_url\.json|uv_cache\.json)$/;
/** Whether the packages' folder holds these files and, but for what the installer notes, no other. */
export async function packagesAre(site: string, expected: ReadonlyMap<string, string>): Promise<boolean> {
  if (!(await each([...expected], ([rel, digest]) => fileIs(join(site, rel), digest))).every(Boolean)) return false;
  let seen = 0;
  for (const { rel, kind } of await pathsOf(site)) {
    if (++seen % NAMES === 0) await breathe();
    if (kind === 'folder' || GENERATED.test(rel) || rel === '.gitignore') continue;
    if (kind === 'link' || !expected.has(rel)) throw new Damaged('Unpinned executable package file');
  }
  return true;
}
export async function sitePackagesAre(folder: string, { wheels }: Platform, computer: boolean): Promise<boolean> {
  const expected = new Map<string, string>();
  for (const files of await wheelFiles(wheels.map(({ sha256 }) => sha256))) {
    if (!files || Object.keys(files).length === 0) return false;
    await breathe();
    for (const [rel, digest] of Object.entries(files)) {
      if (expected.size % NAMES === 0) await breathe();
      if (!portablePath(rel) || !isPin(digest) || (expected.get(rel) ?? digest) !== digest) return false;
      expected.set(rel, digest);
    }
  }
  if (computer) expected.set(NO_BYTECODE[0], revision(NO_BYTECODE[1]));
  return packagesAre(join(folder, SITE), expected);
}

const launchersAre = async (folder: string, item: ToolItem): Promise<boolean> => {
  for (const [name, text] of Object.entries(await launchFiles(item))) if (!(await textIs(join(folder, name), text))) return false;
  return true;
};
async function pythonIs(folder: string, item: ToolItem, bundle: Bundle): Promise<boolean> {
  const state = await interpreterState(folder, item);
  if (state === 'cannotCheck') throw new Error('The interpreter cannot be checked now');
  const platform = platformOf(bundle);
  const lock = platform && (await lockText(platform.lock));
  if (state === 'tampered' || !platform || lock === undefined) return false;
  if (!(await textIs(join(folder, 'requirements.txt'), lock)) || !(await launchersAre(folder, item)) || !(await sitePackagesAre(folder, platform, isComputer(item)))) return false;
  const sizes = await each(await pathsOf(join(folder, '.venv')), async ({ path }) => (await lstat(path)).size, 64);
  return sizes.reduce((a, b) => a + b, 0) <= ENV_LIMIT;
}
async function contentsAre(folder: string, item: ToolItem): Promise<boolean> {
  const { runtime } = item;
  if (!runtime || !(await onlyItsOwn(folder, item))) return false;
  const right = (await fileIs(join(folder, 'source'), runtime.sha256, runtime.size)) && (await textIs(join(folder, 'instructions/SKILL.md'), instructionsOf(item))) && (await stat(commandOf(folder, runtime))).isFile();
  if (!right) return false;
  const bundle = bundleOf(item);
  if (bundle) {
    if (bundle.entry !== runtime.command) return false;
    for (const asset of bundle.assets) {
      const [archive, unpacked] = [join(folder, asset.path), unpackedAt(asset)];
      if (!(await fileIs(archive, asset.sha256, asset.size))) return false;
      if (unpacked !== undefined && !(await (asset.path === ANTLR.archive ? isUnpackedTar : isUnpackedZip)(archive, join(folder, unpacked)))) return false;
    }
    if (bundle.unpack && !(await isUnpackedZip(join(folder, 'source'), join(folder, 'payload')))) return false;
    if (runtime.kind === 'python') return pythonIs(folder, item, bundle);
  }
  return runtime.kind !== 'file' || bundle?.unpack === true || fileIs(commandOf(folder, runtime), runtime.sha256, runtime.size);
}

const CHECKED = 64;
/** The last whole check of each folder: which item it was for, and the stamp of the files it read. */
const checked = new Map<string, { item: string; stamp: string }>();
/** Checks every file. `cannotCheck` when one could not be read, or changed meanwhile: then nobody may use it or delete it. */
export async function verifyState(folder: string, item: ToolItem): Promise<Integrity> {
  let before: string;
  try {
    before = await stampOf(folder);
  } catch (e) {
    return failureOf(e);
  }
  if (item.runtime?.kind === 'python' && (await interpreterState(folder, item)) === 'cannotCheck') return 'cannotCheck';
  const contents = await integrityOf(contentsAre(folder, item));
  if (contents !== 'intact') return contents;
  if ((await stampOf(folder).catch(() => undefined)) !== before) return 'cannotCheck';
  if (checked.size >= CHECKED) checked.clear();
  checked.set(folder, { item: encode(toolItem, item), stamp: before });
  return 'intact';
}
export const verify = async (folder: string, item: ToolItem): Promise<boolean> => (await verifyState(folder, item)) === 'intact';
/** The same before a session uses it: only what changed since the last whole check is read again. */
export async function verifyCached(folder: string, item: ToolItem): Promise<boolean> {
  const { runtime } = item;
  if (!runtime) return false;
  const last = checked.get(folder);
  if (last?.item !== encode(toolItem, item) || (await stampOf(folder).catch(() => undefined)) !== last.stamp) return verify(folder, item);
  if (runtime.kind === 'python') return (await interpreterState(folder, item)) === 'intact' && launchersAre(folder, item).catch(() => false);
  // A program was compared with its checked archive then; no file may have joined it since.
  return extname(commandOf(folder, runtime)) !== '.exe' || onlyItsOwn(folder, item).catch(() => false);
}
/** The interpreter of an installed Python runtime, checked first: dictation runs only what the catalog pinned. */
export const interpreterOf = async (folder: string, item: ToolItem): Promise<string | undefined> =>
  item.runtime?.kind === 'python' && (await verifyCached(folder, item)) ? commandOf(folder, item.runtime) : undefined;
