// What this PC offers a model, and the engine Faber can bring for it: `llama-server` from llama.cpp's own releases, one
// fixed build whose files are known by their digest. Nothing is fetched until the person asks (R622). Unpacking is injected.

import { type Dirent, readdirSync, statSync } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { byCodePoint } from '../../core/text.ts';
import { Fail } from '../../shared/failure.ts';
import type { LocalFit, LocalPc, RemoteFile } from '../../shared/store.ts';

export const SERVER = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';

/** The first driver that runs programs made for CUDA 13. */
const CUDA_DRIVER = 58_000;

export interface Card {
  readonly nvidia: boolean;
  readonly driver: number;
  readonly totalMb: number;
}

/** The PC, from its memory in bytes and its graphics cards as the system gives them. */
export function pcFrom(memoryBytes: number, cards: readonly Card[]): LocalPc {
  return {
    memory: Math.floor(memoryBytes / (1024 * 1024)),
    graphics: cards.reduce((most, card) => Math.max(most, card.totalMb), 0),
    cuda: cards.some((card) => card.nvidia && card.driver >= CUDA_DRIVER),
  };
}

/**
 * `size` is what has to be in memory, in MB. A mixture of experts runs well with most of it in normal memory; any other
 * model slows down as soon as it leaves the card, where 3 GB more go to the conversation and the screen.
 */
export function fit(size: number, experts: boolean, pc: LocalPc): LocalFit {
  if (experts && pc.graphics >= 4_000 && size <= pc.graphics + Math.floor(pc.memory / 2)) return 'good';
  if (!experts && size + 3_000 <= pc.graphics) return 'good';
  const most = pc.graphics + (experts ? Math.floor((pc.memory * 3) / 4) : Math.floor(pc.memory / 2));
  return size <= most ? 'tight' : 'no';
}

/** llama.cpp's build, by its number. */
export const BUILD = 13_489;

type Pinned = readonly [name: string, size: number, sha256: string];

const CUDA: readonly Pinned[] = [
  ['llama-b13489-bin-win-cuda-13.5-x64.zip', 240_125_921, 'cc709e3456156fa67d951a5b745989fd89dfa738ffdaa4fdadba1c80bbf4375f'],
  ['cudart-llama-bin-win-cuda-13.5-x64.zip', 426_314_199, 'c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba'],
];
/** Any other card, and the processor alone when there is none. */
const VULKAN: readonly Pinned[] = [
  ['llama-b13489-bin-win-vulkan-x64.zip', 31_021_227, '62464300050f537e665986b54210ea7018cb3069a632ad09218221598a8649eb'],
];

/**
 * Under Faber's records of the person's decisions, which no agent may write to in any mode: what is here runs without a card
 * (`permissions::FABER_RECORDS`).
 */
const engines = (data: string): string => path.join(data, 'faber-trust', 'local-engine');

/** The engine's folder and the files it is made of, for this PC. Undefined where Faber brings none. */
export function engineFiles(
  data: string,
  pc: LocalPc,
  platform: string = process.platform,
  arch: string = process.arch,
): { folder: string; files: RemoteFile[] } | undefined {
  if (platform !== 'win32' || arch !== 'x64') return undefined;
  const [kind, pinned] = pc.cuda ? (['cuda', CUDA] as const) : (['vulkan', VULKAN] as const);
  return {
    folder: path.join(engines(data), `b${BUILD}-${kind}`),
    files: pinned.map(([name, size, sha256]) => ({
      path: name,
      url: `https://github.com/ggml-org/llama.cpp/releases/download/b${BUILD}/${name}`,
      size,
      sha256,
    })),
  };
}

/** The program that runs a model, and the folders its libraries sit in. */
export interface Runner {
  readonly program: string;
  readonly libraries: string[];
}

const isFile = (file: string): boolean => statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;

/** The engine Faber brought: its folder and whether it is the build this Faber was made with. The newest wins. */
export function ownEngine(data: string): { runner: Runner; current: boolean } | undefined {
  let entries: Dirent[];
  try {
    entries = readdirSync(engines(data), { withFileTypes: true });
  } catch {
    return undefined;
  }
  let best: { build: number; folder: string } | undefined;
  for (const entry of entries) {
    const number = /^b(\d+)-/.exec(entry.name)?.[1];
    const folder = path.join(engines(data), entry.name);
    if (number === undefined || Number(number) > 0xffff_ffff || !isFile(path.join(folder, SERVER))) continue;
    const build = Number(number);
    if (best === undefined || build > best.build || (build === best.build && byCodePoint(folder, best.folder) > 0))
      best = { build, folder };
  }
  if (best === undefined) return undefined;
  return { runner: { program: path.join(best.folder, SERVER), libraries: [best.folder] }, current: best.build >= BUILD };
}

export interface InstallDeps {
  /** Unpacks one zip into a folder, refusing names that would leave it. */
  extract(archive: string, into: string): Promise<void>;
  wait(ms: number): Promise<void>;
  log(text: string): void;
}

const FAILED = 'error.localModel.engineInstall';
const remove = (folder: string): Promise<void> => rm(folder, { recursive: true, force: true }).catch(() => {});
const there = (file: string): Promise<boolean> => stat(file).then(() => true, () => false);

/**
 * Opens the downloaded archives, which wait inside `target`, into the engine that takes their place there, and deletes them with
 * the older engines nobody is using. A failure leaves everything as it was.
 */
export async function installEngine(archives: readonly string[], target: string, deps: InstallDeps): Promise<void> {
  const above = path.dirname(target);
  const staging = path.join(above, '.staging');
  try {
    await swapEngine(archives, target, above, staging, deps);
  } catch (error) {
    // More than a gigabyte, and a full disk may be what went wrong.
    await remove(staging);
    if (error instanceof Fail) throw error;
    deps.log(`faber: the engine of the local models did not unpack: ${String(error)}`);
    throw new Fail(FAILED);
  }
}

async function swapEngine(
  archives: readonly string[],
  target: string,
  above: string,
  staging: string,
  deps: InstallDeps,
): Promise<void> {
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  for (const archive of archives) await deps.extract(archive, staging);
  if (!isFile(path.join(staging, SERVER))) throw new Fail(FAILED);
  const aside = path.join(above, '.old');
  await remove(aside);
  if (await there(target)) await rename(target, aside);
  if (!(await moved(staging, target, deps))) {
    await rename(aside, target).catch(() => {});
    throw new Fail(FAILED);
  }
  await remove(aside);
  for (const archive of archives) await unlink(archive).catch(() => {});
  for (const entry of await readdir(above, { withFileTypes: true }).catch((): Dirent[] => [])) {
    const old = path.join(above, entry.name);
    // Windows moves the folder of a program that runs and keeps the files it uses: the next install takes what is left.
    if (old === target || !entry.isDirectory()) continue;
    if (await rename(old, aside).then(() => true, () => false)) await remove(aside);
  }
}

/** An antivirus reads files that were just written, and until it is done Windows does not move their folder. */
async function moved(from: string, to: string, deps: InstallDeps): Promise<boolean> {
  for (let again = 0; again < 20; again += 1) {
    if (again > 0) await deps.wait(500);
    if (await rename(from, to).then(() => true, () => false)) return true;
  }
  return false;
}
