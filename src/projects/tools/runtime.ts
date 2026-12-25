// Programs Faber installs whole: speech, music and sound tools, and the control of the computer. Each is brought from its own
// source at a pinned digest, made ready in a folder nobody uses yet and checked file by file before it is put in place.
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { asciiLower } from '../../lib/text.ts';
import { openRoot } from '../../native/index.ts';
import { Fail } from '../../shared/failure.ts';
import type { ToolItem } from '../../shared/projects.ts';
import { downloadWith, type Reach } from '../../store/install.ts';
import { get as lockText } from '../runtime-locks/locks.ts';
import { capped, type Downloaded, downloadRoot, reachOf, type Sources, TOO_LARGE } from './download.ts';
import { temporaryCopy } from './kits/files.ts';
import { isComputer } from './kits/store.ts';
import { checkRoot } from './location.ts';
import { isPin, portablePath } from './names.ts';
import { type Asset, bundleOf, launchFiles, platformOf } from './runtime/bundles.ts';
import { ANTLR, NO_BYTECODE, SITE, unpackedAt, verify } from './runtime/integrity.ts';
import { recordInterpreter } from './runtime/interpreter.ts';
import { FILE_LIMIT, validateRuntime } from './runtime/pins.ts';
import { type Start, runUv, uvArguments, uvStart } from './runtime/uv.ts';
import { ENV_LIMIT, fileIs } from './runtime/walk.ts';
import { commandOf, instructionsOf } from './runtime/words.ts';
import type { Stock } from './stock.ts';
import { unpackTar, unpackZip } from './unpack.ts';

export { COMPUTER, isComputer } from './kits/store.ts';
export { interpreterOf, verify, verifyCached, verifyState } from './runtime/integrity.ts';
export { findUv } from './runtime/uv.ts';
export { launchOf, lineOf } from './runtime/words.ts';

/** What an install of a runtime needs of the computer. */
export interface RuntimePorts {
  /** The path of uv, which only the Python runtimes need. */
  uv(): Promise<string | undefined>;
  readonly start: Start;
  /** Free memory of the graphics card, in MB; null when there is none to ask. */
  vram(): Promise<number | null>;
  /** Free room where a folder is. */
  space(folder: string): Promise<number>;
}
/** The free room of the drive that holds a folder. */
export async function spaceAt(folder: string): Promise<number> {
  using root = await openRoot(folder);
  return await root.availableSpace();
}

const MODEL_LIMIT = 3 * 1024 * 1024 * 1024;
const fail = (what: 'digest' | 'host' | 'install' | 'python' | 'size' | 'space' | 'uvMissing' | 'vram'): Fail => new Fail(`error.tools.${what}`);

/** Whether this system has a build of it. */
export function available(item: ToolItem): boolean {
  const processor = item.runtime?.kind === 'file' || process.arch === (process.platform === 'darwin' ? 'arm64' : 'x64');
  return processor && platformOf(bundleOf(item)) !== undefined;
}
/** What an install downloads, in bytes. */
export function downloadSize(item: ToolItem): number {
  const bundle = bundleOf(item);
  return [...(bundle?.assets ?? []), ...(platformOf(bundle)?.wheels ?? [])].reduce((total, { size }) => total + size, item.runtime?.size ?? 0);
}

/** Brings the release, its models and its packages, each checked as it lands. */
export async function downloadRuntime(stock: Stock, item: ToolItem, ports: RuntimePorts, network: Reach, source?: string): Promise<Downloaded> {
  const { runtime } = item;
  if (!runtime) throw new Fail('error.tools.unknown');
  validateRuntime(runtime);
  const bundle = bundleOf(item);
  if (!bundle) throw fail('host');
  if (bundle.entry !== runtime.command) throw fail('digest');
  const platform = platformOf(bundle);
  if (!available(item) || !platform) throw fail('host');
  if (runtime.min_vram_mb !== undefined && !(((await ports.vram().catch(() => null)) ?? 0) >= runtime.min_vram_mb)) throw fail('vram');
  if (runtime.kind === 'python' && (await ports.uv()) === undefined) throw fail('uvMissing');
  const reach = reachOf(network, source, () => fail('host'));
  const root = await downloadRoot(stock, item);
  await checkRoot(stock, root);
  await mkdir(root, { recursive: true });
  const free = await ports.space(root).catch(() => {
    throw fail('install');
  });
  if (free < downloadSize(item) + (runtime.kind === 'python' ? ENV_LIMIT : FILE_LIMIT)) throw fail('space');
  const own = await temporaryCopy(root, '.staging-');
  const packages = new Map<string, string>();
  let archive: string | undefined;
  try {
    await mkdir(own.path);
    const release: Asset = { source: runtime.source, sha256: runtime.sha256, size: runtime.size, path: 'source' };
    for (const asset of [release, ...bundle.assets, ...platform.wheels]) {
      if (!portablePath(asset.path) || !isPin(asset.sha256) || asset.size === 0 || asset.size > MODEL_LIMIT) throw fail('size');
      const path = join(own.path, randomUUID());
      const digest = await downloadWith(reach.loopback ? `${reach.loopback}/${asset.path}` : asset.source, path, reach, capped(asset.size)).catch((e: unknown) => {
        throw fail(e instanceof Error && e.message.includes(TOO_LARGE) ? 'digest' : 'install');
      });
      if (digest !== asset.sha256 || !(await fileIs(path, asset.sha256, asset.size))) throw fail('digest');
      archive ??= path;
      packages.set(asset.path, path);
    }
  } catch (e) {
    await own.done();
    throw e;
  }
  return { archive: archive!, packages, done: () => own.done() };
}

/** Puts a checked download in a staging folder: moved when it is Faber's own, copied when it is the person's file. */
export async function bring(source: string, target: string, staging: string): Promise<void> {
  const folder = dirname(source);
  if (dirname(folder) === dirname(staging) && basename(folder).startsWith('.staging-')) await rename(source, target);
  else await copyFile(source, target);
}
/** Deletes what uv leaves for building packages, which no runtime does: it would run at every start. */
async function dropHooks(site: string): Promise<void> {
  for (const name of ['_virtualenv.py', '_virtualenv.pth']) await rm(join(site, name), { force: true });
  for (const name of await readdir(join(site, '__pycache__')).catch(() => [])) {
    const plain = process.platform === 'win32' ? asciiLower(name) : name;
    if (plain.startsWith('_virtualenv.') && plain.endsWith('.pyc')) await rm(join(site, '__pycache__', name));
  }
}
async function makePython(item: ToolItem, { packages }: Sources, dest: string, { uv, start }: RuntimePorts): Promise<void> {
  const program = await uv();
  if (program === undefined) throw fail('uvMissing');
  const platform = platformOf(bundleOf(item));
  if (!platform) throw fail('host');
  const lock = await lockText(platform.lock);
  if (lock === undefined) throw fail('digest');
  const wheels = join(dest, 'wheels');
  await mkdir(wheels);
  for (const { path, sha256, size } of platform.wheels) {
    const file = packages.get(path);
    if (file === undefined || !(await fileIs(file, sha256, size).catch(() => false))) throw fail('digest');
    await bring(file, join(wheels, path), dest);
  }
  await writeFile(join(dest, 'requirements.txt'), lock);
  const [environment, install] = uvArguments(dest, item.runtime!);
  await runUv(start, uvStart(program, dest, environment)).catch((e: unknown) => {
    // This step is also the one that downloads a Python of its own.
    throw item.runtime!.python === undefined ? e : fail('python');
  });
  await runUv(start, uvStart(program, dest, install));
  const site = join(dest, SITE);
  await dropHooks(site);
  if (isComputer(item)) await writeFile(join(site, NO_BYTECODE[0]), NO_BYTECODE[1]);
  await rm(wheels, { recursive: true });
  await recordInterpreter(dest, item);
  for (const [name, text] of Object.entries(await launchFiles(item))) await writeFile(join(dest, name), text);
}
/** Makes a runtime in the new folder `dest` from files that are checked again here. Nothing is downloaded and no package is
 * built, but for the Python of its own that uv may fetch. */
export async function extractRuntime(item: ToolItem, sources: Sources, dest: string, ports: RuntimePorts): Promise<void> {
  const { runtime } = item;
  if (!runtime) throw new Fail('error.tools.unknown');
  validateRuntime(runtime);
  if (!(await fileIs(sources.archive, runtime.sha256, runtime.size).catch(() => false))) throw fail('digest');
  await mkdir(dest);
  const release = join(dest, 'source');
  await bring(sources.archive, release, dest);
  const bundle = bundleOf(item);
  for (const asset of bundle?.assets ?? []) {
    const file = sources.packages.get(asset.path);
    if (file === undefined || !(await fileIs(file, asset.sha256, asset.size).catch(() => false))) throw fail('digest');
    const [target, unpacked] = [join(dest, asset.path), unpackedAt(asset)];
    await mkdir(dirname(target), { recursive: true });
    await bring(file, target, dest);
    if (unpacked !== undefined) await (asset.path === ANTLR.archive ? unpackTar : unpackZip)(target, join(dest, unpacked));
  }
  if (bundle?.unpack) await unpackZip(release, join(dest, 'payload'));
  if (runtime.kind === 'python') await makePython(item, sources, dest, ports);
  else if (!bundle?.unpack) {
    const target = commandOf(dest, runtime);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(release, target);
  }
  await mkdir(join(dest, 'instructions'));
  await writeFile(join(dest, 'instructions/SKILL.md'), instructionsOf(item));
  if (!(await verify(dest, item))) throw fail('digest');
}
