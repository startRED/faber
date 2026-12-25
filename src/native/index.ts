// The TypeScript side of the native addon: finds and loads it on first use, turns its raw objects into the ones `types.ts`
// promises, and its failures into `NativeError`. The Rust half is `native/src`; nothing else may load the addon itself.
import { closeSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Socket } from 'node:net';
import path from 'node:path';
import type {
  Capture, CapturedFile, CleanupEntry, Closable, DesiredFile, DetachedOptions, EnvChanges, ExpectedFile, FileMetadata, FrontWindow, GraphicsCard,
  HeldFile, JobAccounting, ManyFiles, MemoryDirectory, NativeChild, NativeErrorCode, NativeFailure, NativePty, PipeConnection, ProcessIdentity, ProcessInfo,
  ProcessTree, ProtectedRoot, PtyOptions, RefusalWhy, Removal, SeenFile, SpawnOptions, SwapStage, UserPathValue,
} from './types.ts';

export type * from './types.ts';

// ---------------------------------------------------------------------------------------------------------------- failures

/** What a person is told when the addon is not there: a broken installation. */
export const MISSING_KEY = 'error.native.missing';

export class NativeError extends Error implements NativeFailure {
  readonly code: NativeErrorCode;
  readonly osCode?: number;
  readonly refusal?: { readonly why: RefusalWhy; readonly path: string };

  constructor(code: NativeErrorCode, message: string, more: { osCode?: number; refusal?: NativeFailure['refusal']; cause?: unknown } = {}) {
    super(message, more.cause === undefined ? undefined : { cause: more.cause });
    this.name = 'NativeError';
    this.code = code;
    if (more.osCode !== undefined) this.osCode = more.osCode;
    if (more.refusal) this.refusal = more.refusal;
  }
}

/** Takes apart what `fail` in `native/src/lib.rs` put together. */
function parse(text: string): NativeError | null {
  const parts = text.split('\u001f');
  if (parts[0] !== 'faber' || parts.length < 6) return null;
  const [, code, os, why, place] = parts;
  return new NativeError(code ?? 'Other', parts.slice(5).join('\u001f'), {
    ...(os ? { osCode: Number(os) } : {}),
    ...(why ? { refusal: { why: why as RefusalWhy, path: place ?? '' } } : {}),
  });
}

function understood(error: unknown): unknown {
  if (error instanceof NativeError || !(error instanceof Error)) return error;
  return parse(error.message) ?? error;
}

function ask<T>(call: () => T): T {
  try { return call(); } catch (error) { throw understood(error); }
}

async function later<T>(call: () => Promise<T>): Promise<T> {
  try { return await call(); } catch (error) { throw understood(error); }
}

// ------------------------------------------------------------------------------------------------------------------ loading

interface RawClosable { close(): void }
interface RawEnd { fd(): number; inOwnTree(): boolean }
interface RawTree extends RawClosable {
  root(): ProcessIdentity | null;
  retired(): boolean;
  members(): ProcessIdentity[];
  activeCount(): number;
  terminate(): void;
  accounting(): JobAccounting;
  peakMemory(): number;
  setMemoryCap(bytes: number): void;
  setCpuCap(percent: number | null): void;
}
interface RawChild extends RawClosable {
  pid(): number;
  tree(): RawTree;
  stdio(index: number): RawEnd;
  watch(endTree: boolean, ended: () => void): void;
  exitCode(): number | null;
  kill(): void;
}
interface RawPty { pid(): number; tree(): RawTree; output(): RawEnd; input(): RawEnd; resize(cols: number, rows: number): void; watch(ended: (code: number | null) => void): void }
interface RawCapture { fingerprint: Buffer; token?: Buffer | null; size: number }
interface RawFile extends RawClosable {
  metadata(): Promise<FileMetadata>;
  read(position: number, length: number): Promise<Buffer>;
  readStable(fingerprint: Buffer, limit: number): Promise<Buffer>;
  write(position: number, bytes: Buffer): Promise<void>;
  copyTo(to: RawFile, limit: number): Promise<number>;
  sync(): Promise<void>;
  setReadOnly(readOnly: boolean): Promise<void>;
  setModified(ns: bigint): Promise<void>;
  identity(): Promise<Buffer>;
  fingerprint(): Promise<Buffer>;
  capture(): Promise<RawCapture>;
  protection(): Promise<Buffer>;
  allocated(): Promise<number>;
  changedAtMs(): Promise<number>;
  resolvedPath(): Promise<string | null>;
  singleName(): boolean;
}
interface RawStep { stage(): SwapStage; file(): RawFile; answer(go: boolean): void }
interface RawVersion { mark: Buffer; bytes: Buffer }
interface RawCleanup { path: string; identity?: Buffer | null }
interface RawSeen { late: boolean; error?: string | null; fingerprint?: Buffer | null; token?: Buffer | null; size: number; protection?: Buffer | null; place?: string | null; placeError?: string | null }
interface RawMany extends RawClosable {
  seen(): RawSeen[];
  keepOnly(which: readonly number[]): void;
  read(which: readonly number[]): Promise<{ bytes?: Buffer | null; error?: string | null }[]>;
}
interface RawRoot extends RawClosable {
  path(): string;
  identity(): Buffer;
  availableSpace(): Promise<number>;
  openFile(path: string): Promise<RawFile>;
  openCaptured(path: string): Promise<{ file(): RawFile; capture(): RawCapture; protection(): Buffer }>;
  openMany(paths: readonly string[], keep: number, within: number): Promise<RawMany>;
  openRemovable(path: string): Promise<RawFile>;
  removePreserved(path: string, file: RawFile): Promise<string | null>;
  removeOwned(path: string): Promise<void>;
  privateCreate(path: string): Promise<RawFile>;
  privateWrite(path: string, bytes: Buffer): Promise<void>;
  renameNew(from: string, to: string): Promise<void>;
  replaceOwned(path: string, expected: RawVersion, desired: RawVersion): Promise<void>;
  mutate(path: string, expected: RawVersion | null, desired: RawVersion | null, temporary: string, journal: (step: RawStep) => void, done: (error: string) => void): void;
  finishSwap(path: string, temporary: string): Promise<void>;
  validateSwap(path: string, temporary: string): Promise<void>;
  recoverCleanup(path: string, temporary: string): Promise<string[]>;
  recoverCleanupTree(): Promise<RawCleanup[]>;
  inspectCleanupTree(): Promise<RawCleanup[]>;
}
interface RawMemoryDirectory extends RawClosable {
  resolvedPath(): Promise<string>;
  identity(): Promise<string>;
  file(name: string, create: boolean): Promise<RawFile>;
  replacementFile(name: string): Promise<RawFile>;
  removalFile(name: string): Promise<RawFile>;
  under(relative: string): Promise<RawMemoryDirectory>;
  createUnder(name: string): Promise<RawMemoryDirectory>;
  names(limit: number): Promise<string[]>;
  namesBounded(limit: number): Promise<{ names: string[]; incomplete: boolean }>;
  replace(file: RawFile, target: string): Promise<void>;
  publish(file: RawFile, target: string): Promise<void>;
  discard(file: RawFile): Promise<void>;
  relocateDirectory(source: string, destination: RawMemoryDirectory, target: string, expectedIdentity: string): Promise<void>;
}
/** Without a value the variable is removed. */
interface RawRemoval extends RawClosable { attempt(limitMs: number, quiet: boolean): Promise<void> }
interface RawChange { name: string; value?: string }

interface Addon {
  spawn(options: { file: string; args: string[]; cwd?: string; env: RawChange[]; belowNormal: boolean; memoryCap?: number; desktop?: string }): Promise<RawChild>;
  spawnDetached(file: string, args: string[], cwd: string | undefined, env: RawChange[], verbatim?: string): Promise<void>;
  residentBytes(identities: ProcessIdentity[]): Promise<number[]>;
  openPty(options: { file: string; args: string[]; cwd: string; env: RawChange[]; cols: number; rows: number }): Promise<RawPty>;
  openRoot(path: string): Promise<RawRoot>;
  openPlainFile(root: string, path: string): Promise<RawFile>;
  openCatalogFile(root: string, path: string): Promise<RawFile>;
  openRegular(path: string): Promise<RawFile>;
  unlinked(path: string): Promise<boolean>;
  removeTree(path: string, keepRoot: boolean): Promise<void>;
  openRemoval(path: string): Promise<RawRemoval>;
  lockFile(path: string): Promise<RawClosable | null>;
  createCloned(input: RawFile, dest: string): Promise<{ file(): RawFile; cloned(): boolean }>;
  renameNew(from: string, to: string): Promise<void>;
  writeUserOnly(path: string, bytes: Buffer): Promise<void>;
  privateDir(path: string): Promise<void>;
  swapPaths(path: string, temporary: string): string[];
  graphicsCards(): Promise<{ nvidia: boolean; driver: number; totalMb: number; freeMb?: number | null }[]>;
  availableVramMb(): Promise<number | null>;
  cardUse(pid: number, overMs: number): Promise<{ percent: number; memory: number } | null>;
  // Windows only from here: elsewhere the addon does not have them.
  listenUserPipe?(name: string, onClient: (end: RawEnd) => void): Promise<RawClosable>;
  connectUserPipe?(name: string): Promise<RawEnd>;
  openMemoryDirectory?(root: string, relative: string, create: boolean): Promise<RawMemoryDirectory>;
  processes?(): Promise<ProcessInfo[]>;
  endPrograms?(paths: string[]): Promise<number>;
  folderHeld?(folder: string): Promise<boolean>;
  programsNamed?(name: string): Promise<string[]>;
  endWithThis?(pid: number): Promise<RawClosable>;
  createDesktop?(name: string): RawClosable;
  openBuildBudget?(name: string, tokens: number): RawClosable;
  holdInstance?(id: string, onLaunch: () => void): Promise<RawClosable | null>;
  backgroundThread?(): void;
  threadPriority?(): number;
  isRemoteDrive?(letter: string): boolean;
  userLanguage?(): string | null;
  readUserPath?(key: string): Promise<{ text: string; expand: boolean } | null>;
  changeUserPath?(key: string, seen: { text: string; expand: boolean } | null, text: string, expand: boolean): Promise<boolean>;
  notificationState?(): number;
  fullScreenInFront?(): boolean;
  frontWindow?(ownPid: number): number[] | null;
}

/** Where the addon may be, best first: beside the packaged app, then in the repository. */
export function addonPlaces(resources: string | undefined = (process as { resourcesPath?: string }).resourcesPath): string[] {
  const own = path.join('native', 'prebuilt', `${process.platform}-${process.arch}`, 'faber-native.node');
  const places = [path.resolve(import.meta.dirname, '..', '..', own)];
  if (resources) places.unshift(path.join(resources, 'faber-native.node'), path.join(resources, own), path.join(resources, 'app.asar.unpacked', own));
  return places;
}

/** Loads the addon at the first of `places` that has it. */
export function loadAddon(places: readonly string[]): unknown {
  const found = places.find((place) => existsSync(place));
  if (!found) throw new NativeError('Missing', MISSING_KEY, { cause: `looked in ${places.join(', ')}` });
  try { return createRequire(import.meta.url)(found) as unknown; } catch (cause) { throw new NativeError('Missing', MISSING_KEY, { cause }); }
}

let loaded: Addon | undefined;
function addon(): Addon {
  return loaded ??= loadAddon(addonPlaces()) as Addon;
}

/** Fails now, with `error.native.missing`, instead of at the first call. */
export function requireNative(): void {
  addon();
}

function only<K extends keyof Addon>(name: K): NonNullable<Addon[K]> {
  const call = addon()[name];
  if (!call) throw new NativeError('Unsupported', `${name} is not available on ${process.platform}`);
  return call as NonNullable<Addon[K]>;
}

// ----------------------------------------------------------------------------------------------------------------- helpers

function buffer(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Node opens the pipe itself and closes it with the socket. */
function socket(end: RawEnd, use: { readable: boolean; writable: boolean }): Socket {
  const fd = ask(() => end.fd());
  try { return new Socket({ fd, ...use }); } catch (error) {
    closeSync(fd);
    throw error;
  }
}

/** In the order given: of two spellings of one name the last counts, and only the system knows which spellings are one name. */
function changes(env: EnvChanges = {}): RawChange[] {
  return Object.entries(env).map(([name, value]) => (value === null ? { name } : { name, value }));
}

/** Runs `setUp`; if it fails, the program that already runs is ended first: nobody would know of it. */
function owned<T>(undo: () => void, made: readonly Socket[], setUp: () => T): T {
  try { return setUp(); } catch (error) {
    undo();
    for (const end of made) end.destroy();
    throw error;
  }
}

class Hold implements Closable {
  readonly #raw: RawClosable;
  constructor(raw: RawClosable) { this.#raw = raw; }
  close(): void { this.#raw.close(); }
  [Symbol.dispose](): void { this.close(); }
}

// --------------------------------------------------------------------------------------------------------------- processes

class Tree implements ProcessTree {
  readonly #raw: RawTree;
  readonly root: ProcessIdentity;
  constructor(raw: RawTree, pid: number) {
    this.#raw = raw;
    this.root = raw.root() ?? { pid, created: 0n };
  }
  get retired(): boolean { return this.#raw.retired(); }
  members(): ProcessIdentity[] { return ask(() => this.#raw.members()); }
  descendants(): ProcessIdentity[] {
    return this.members().filter((member) => member.pid !== this.root.pid || member.created !== this.root.created);
  }
  activeCount(): number { return ask(() => this.#raw.activeCount()); }
  accounting(): JobAccounting { return ask(() => this.#raw.accounting()); }
  peakMemory(): number { return ask(() => this.#raw.peakMemory()); }
  setMemoryCap(bytes: number): void { ask(() => this.#raw.setMemoryCap(bytes)); }
  setCpuCap(percent: number | null): void { ask(() => this.#raw.setCpuCap(percent)); }
  terminate(): void { this.#raw.terminate(); }
  async finish(withinMs = 5000): Promise<boolean> {
    this.terminate();
    const deadline = performance.now() + withinMs;
    for (;;) {
      try { if (this.activeCount() === 0) return true; } catch { return false; }
      if (performance.now() >= deadline) return false;
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
  }
  close(): void { this.#raw.close(); }
  [Symbol.dispose](): void { this.close(); }
}

class Child implements NativeChild {
  readonly #raw: RawChild;
  readonly #abandon: (error: Error) => void;
  readonly pid: number;
  readonly tree: ProcessTree;
  readonly stdin: Socket;
  readonly stdout: Socket;
  readonly stderr: Socket;
  readonly exited: Promise<number>;
  constructor(raw: RawChild, endTree: boolean) {
    this.#raw = raw;
    this.pid = raw.pid();
    this.tree = new Tree(raw.tree(), this.pid);
    const { promise, resolve, reject } = Promise.withResolvers<number>();
    this.exited = promise;
    this.#abandon = reject;
    // Nobody has to await it: a child closed early must not become an unhandled rejection.
    promise.catch(() => {});
    const made: Socket[] = [];
    const end = (index: number, use: { readable: boolean; writable: boolean }): Socket => {
      const one = socket(raw.stdio(index), use);
      made.push(one);
      return one;
    };
    [this.stdin, this.stdout, this.stderr] = owned(() => { this.tree.close(); raw.close(); }, made, () => {
      ask(() => raw.watch(endTree, () => {
        try {
          const code = raw.exitCode();
          if (code !== null) resolve(code);
        } catch (error) { reject(understood(error)); }
      }));
      return [end(0, { readable: false, writable: true }), end(1, { readable: true, writable: false }), end(2, { readable: true, writable: false })] as const;
    });
    // Writing to a program that already ended is ordinary: `exited` and the end of the output say so.
    this.stdin.on('error', () => {});
  }
  kill(): void { ask(() => this.#raw.kill()); }
  close(): void {
    this.tree.close();
    this.#raw.close();
    for (const end of [this.stdin, this.stdout, this.stderr]) end.destroy();
    this.#abandon(new NativeError('Closed', 'the process was closed before it ended'));
  }
  [Symbol.dispose](): void { this.close(); }
}

export async function spawn(options: SpawnOptions): Promise<NativeChild> {
  const { file, args = [], cwd, env, belowNormal = false, memoryCap, desktop, endTreeWithRoot = true } = options;
  const raw = await later(() => addon().spawn({
    file, args: [...args], env: changes(env), belowNormal,
    ...(cwd === undefined ? {} : { cwd }), ...(memoryCap === undefined ? {} : { memoryCap }), ...(desktop === undefined ? {} : { desktop }),
  }));
  return new Child(raw, endTreeWithRoot);
}

export function spawnDetached({ file, args = [], cwd, env, verbatim }: DetachedOptions): Promise<void> {
  return later(() => addon().spawnDetached(file, [...args], cwd, changes(env), verbatim));
}

export function processes(): Promise<ProcessInfo[]> { return later(() => only('processes')()); }
export function residentBytes(identities: readonly ProcessIdentity[]): Promise<number[]> {
  return later(() => addon().residentBytes(identities.map(({ pid, created }) => ({ pid, created }))));
}
export function endPrograms(paths: readonly string[]): Promise<number> { return later(() => only('endPrograms')([...paths])); }
export function createDesktop(name: string): Closable { return new Hold(ask(() => only('createDesktop')(name))); }
export function openBuildBudget(name: string, tokens: number): Closable { return new Hold(ask(() => only('openBuildBudget')(name, tokens))); }
export function backgroundThread(): void { ask(() => only('backgroundThread')()); }
export function threadPriority(): number { return ask(() => only('threadPriority')()); }

// --------------------------------------------------------------------------------------------------------- command channel

export async function listenUserPipe(name: string, onClient: (client: PipeConnection) => void): Promise<Closable> {
  return new Hold(await later(() => only('listenUserPipe')(name, (end) => {
    let connected: Socket;
    try { connected = socket(end, { readable: true, writable: true }); } catch { return; }
    onClient({ socket: connected, inOwnTree: end.inOwnTree() });
  })));
}

export async function connectUserPipe(name: string): Promise<Socket> {
  return socket(await later(() => only('connectUserPipe')(name)), { readable: true, writable: true });
}

// --------------------------------------------------------------------------------------------------------- protected files

const rawFiles = new WeakMap<HeldFile, RawFile>();
const rawDirectories = new WeakMap<MemoryDirectory, RawMemoryDirectory>();

function rawOf<K extends object, V>(known: WeakMap<K, V>, value: K): V {
  const raw = known.get(value);
  if (!raw) throw new NativeError('InvalidInput', 'not an object of the native addon');
  return raw;
}

function captured(raw: RawCapture): Capture {
  return { fingerprint: raw.fingerprint, token: raw.token ?? null, size: raw.size };
}

class Held implements HeldFile {
  readonly #raw: RawFile;
  constructor(raw: RawFile) {
    this.#raw = raw;
    rawFiles.set(this, raw);
  }
  close(): void { this.#raw.close(); }
  [Symbol.dispose](): void { this.close(); }
  metadata(): Promise<FileMetadata> { return later(() => this.#raw.metadata()); }
  read(position: number, length: number): Promise<Buffer> { return later(() => this.#raw.read(position, length)); }
  readStable(fingerprint: Uint8Array, limit: number): Promise<Buffer> { return later(() => this.#raw.readStable(buffer(fingerprint), limit)); }
  write(position: number, bytes: Uint8Array): Promise<void> { return later(() => this.#raw.write(position, buffer(bytes))); }
  copyTo(to: HeldFile, limit: number): Promise<number> { return later(() => this.#raw.copyTo(rawOf(rawFiles, to), limit)); }
  sync(): Promise<void> { return later(() => this.#raw.sync()); }
  setReadOnly(readOnly: boolean): Promise<void> { return later(() => this.#raw.setReadOnly(readOnly)); }
  setModified(ns: bigint): Promise<void> { return later(() => this.#raw.setModified(ns)); }
  identity(): Promise<Buffer> { return later(() => this.#raw.identity()); }
  fingerprint(): Promise<Buffer> { return later(() => this.#raw.fingerprint()); }
  async capture(): Promise<Capture> { return captured(await later(() => this.#raw.capture())); }
  protection(): Promise<Buffer> { return later(() => this.#raw.protection()); }
  allocated(): Promise<number> { return later(() => this.#raw.allocated()); }
  changedAtMs(): Promise<number> { return later(() => this.#raw.changedAtMs()); }
  resolvedPath(): Promise<string | null> { return later(() => this.#raw.resolvedPath()); }
  singleName(): boolean { return ask(() => this.#raw.singleName()); }
}

async function held(call: () => Promise<RawFile>): Promise<HeldFile> {
  return new Held(await later(call));
}

function expectedVersion(file: ExpectedFile): RawVersion {
  return { mark: buffer(file.fingerprint), bytes: buffer(file.bytes) };
}

function desiredVersion(file: DesiredFile): RawVersion {
  return { mark: buffer(file.protection), bytes: buffer(file.bytes) };
}

function cleanup(entries: RawCleanup[]): CleanupEntry[] {
  return entries.map((entry) => ({ path: entry.path, identity: entry.identity ?? null }));
}

/** One file's failure among others that went well: the same error as when it is asked for alone. */
const failure = (text: string | null | undefined): unknown => parse(text ?? '') ?? new NativeError('Other', text ?? 'the addon gave no answer');

function seenFile(raw: RawSeen): SeenFile {
  if (raw.late) return { found: 'late' };
  const { fingerprint, protection } = raw;
  if (!fingerprint || !protection) return { found: 'failed', error: failure(raw.error) };
  return {
    found: 'open', fingerprint, token: raw.token ?? null, size: raw.size, protection,
    resolvedPath: async () => {
      if (raw.placeError) throw failure(raw.placeError);
      return raw.place ?? null;
    },
  };
}

class Many implements ManyFiles {
  readonly #raw: RawMany;
  readonly files: readonly SeenFile[];
  constructor(raw: RawMany) {
    this.#raw = raw;
    this.files = raw.seen().map(seenFile);
  }
  close(): void { this.#raw.close(); }
  [Symbol.dispose](): void { this.close(); }
  keepOnly(which: readonly number[]): void { this.#raw.keepOnly(which); }
  async read(which: readonly number[]): Promise<({ readonly bytes: Buffer } | { readonly error: unknown })[]> {
    const read = await later(() => this.#raw.read(which));
    return read.map(({ bytes, error }) => (bytes ? { bytes } : { error: failure(error) }));
  }
}

class RootFolder implements ProtectedRoot {
  readonly #raw: RawRoot;
  readonly path: string;
  readonly identity: Buffer;
  constructor(raw: RawRoot) {
    this.#raw = raw;
    this.path = raw.path();
    this.identity = raw.identity();
  }
  close(): void { this.#raw.close(); }
  [Symbol.dispose](): void { this.close(); }
  availableSpace(): Promise<number> { return later(() => this.#raw.availableSpace()); }
  openFile(file: string): Promise<HeldFile> { return held(() => this.#raw.openFile(file)); }
  async openCaptured(file: string): Promise<CapturedFile> {
    const raw = await later(() => this.#raw.openCaptured(file));
    return { ...captured(raw.capture()), protection: raw.protection(), file: new Held(raw.file()) };
  }
  async openMany(files: readonly string[], { keep, within }: { readonly keep: number; readonly within: number }): Promise<ManyFiles> {
    return new Many(await later(() => this.#raw.openMany(files, keep, within)));
  }
  openRemovable(file: string): Promise<HeldFile> { return held(() => this.#raw.openRemovable(file)); }
  removePreserved(name: string, file: HeldFile): Promise<string | null> { return later(() => this.#raw.removePreserved(name, rawOf(rawFiles, file))); }
  removeOwned(name: string): Promise<void> { return later(() => this.#raw.removeOwned(name)); }
  privateCreate(name: string): Promise<HeldFile> { return held(() => this.#raw.privateCreate(name)); }
  privateWrite(name: string, bytes: Uint8Array): Promise<void> { return later(() => this.#raw.privateWrite(name, buffer(bytes))); }
  renameNew(from: string, to: string): Promise<void> { return later(() => this.#raw.renameNew(from, to)); }
  replaceOwned(name: string, expected: ExpectedFile, desired: DesiredFile): Promise<void> {
    return later(() => this.#raw.replaceOwned(name, expectedVersion(expected), desiredVersion(desired)));
  }
  mutate(
    name: string, expected: ExpectedFile | null, desired: DesiredFile | null, temporary: string,
    journal: (stage: SwapStage, file: HeldFile) => void | Promise<void>,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      // The caller's own failure says more than "the swap was not journaled".
      let refused: { error: unknown } | undefined;
      const step = async (raw: RawStep): Promise<void> => {
        let file: HeldFile | undefined;
        try {
          file = new Held(raw.file());
          await journal(raw.stage(), file);
        } catch (error) { refused = { error }; }
        file?.close();
        raw.answer(!refused);
      };
      const done = (error: string): void => {
        if (!error) resolve();
        else reject(refused ? refused.error : parse(error) ?? new Error(error));
      };
      ask(() => this.#raw.mutate(name, expected && expectedVersion(expected), desired && desiredVersion(desired), temporary, (raw) => { void step(raw); }, done));
    });
  }
  finishSwap(name: string, temporary: string): Promise<void> { return later(() => this.#raw.finishSwap(name, temporary)); }
  validateSwap(name: string, temporary: string): Promise<void> { return later(() => this.#raw.validateSwap(name, temporary)); }
  recoverCleanup(name: string, temporary: string): Promise<string[]> { return later(() => this.#raw.recoverCleanup(name, temporary)); }
  async recoverCleanupTree(): Promise<CleanupEntry[]> { return cleanup(await later(() => this.#raw.recoverCleanupTree())); }
  async inspectCleanupTree(): Promise<CleanupEntry[]> { return cleanup(await later(() => this.#raw.inspectCleanupTree())); }
}

class Folder implements MemoryDirectory {
  readonly #raw: RawMemoryDirectory;
  constructor(raw: RawMemoryDirectory) {
    this.#raw = raw;
    rawDirectories.set(this, raw);
  }
  close(): void { this.#raw.close(); }
  [Symbol.dispose](): void { this.close(); }
  resolvedPath(): Promise<string> { return later(() => this.#raw.resolvedPath()); }
  identity(): Promise<string> { return later(() => this.#raw.identity()); }
  file(name: string, create: boolean): Promise<HeldFile> { return held(() => this.#raw.file(name, create)); }
  replacementFile(name: string): Promise<HeldFile> { return held(() => this.#raw.replacementFile(name)); }
  removalFile(name: string): Promise<HeldFile> { return held(() => this.#raw.removalFile(name)); }
  async under(relative: string): Promise<MemoryDirectory> { return new Folder(await later(() => this.#raw.under(relative))); }
  async createUnder(name: string): Promise<MemoryDirectory> { return new Folder(await later(() => this.#raw.createUnder(name))); }
  names(limit: number): Promise<string[]> { return later(() => this.#raw.names(limit)); }
  namesBounded(limit: number): Promise<{ names: string[]; incomplete: boolean }> { return later(() => this.#raw.namesBounded(limit)); }
  replace(file: HeldFile, target: string): Promise<void> { return later(() => this.#raw.replace(rawOf(rawFiles, file), target)); }
  publish(file: HeldFile, target: string): Promise<void> { return later(() => this.#raw.publish(rawOf(rawFiles, file), target)); }
  discard(file: HeldFile): Promise<void> { return later(() => this.#raw.discard(rawOf(rawFiles, file))); }
  relocateDirectory(source: string, destination: MemoryDirectory, target: string, expectedIdentity: string): Promise<void> {
    return later(() => this.#raw.relocateDirectory(source, rawOf(rawDirectories, destination), target, expectedIdentity));
  }
}

export async function openRoot(folder: string): Promise<ProtectedRoot> { return new RootFolder(await later(() => addon().openRoot(folder))); }
export async function openMemoryDirectory(root: string, { relative = '', create = false }: { relative?: string; create?: boolean } = {}): Promise<MemoryDirectory> {
  return new Folder(await later(() => only('openMemoryDirectory')(root, relative, create)));
}
export function openPlainFile(root: string, file: string): Promise<HeldFile> { return held(() => addon().openPlainFile(root, file)); }
export function openCatalogFile(root: string, file: string): Promise<HeldFile> { return held(() => addon().openCatalogFile(root, file)); }
export function openRegular(file: string): Promise<HeldFile> { return held(() => addon().openRegular(file)); }
export function unlinked(file: string): Promise<boolean> { return later(() => addon().unlinked(file)); }
export function removeTree(folder: string, { keepRoot = false }: { keepRoot?: boolean } = {}): Promise<void> {
  return later(() => addon().removeTree(folder, keepRoot));
}
export async function openRemoval(folder: string): Promise<Removal> {
  const raw = await later(() => addon().openRemoval(folder));
  const close = (): void => raw.close();
  return { attempt: (limitMs, { quiet = false } = {}) => later(() => raw.attempt(limitMs, quiet)), close, [Symbol.dispose]: close };
}
/** Kept here until closed: a lock the garbage collector could let go would be no lock. */
const locks = new Set<Closable>();
function kept(raw: RawClosable | null): Closable | null {
  if (!raw) return null;
  const close = (): void => {
    locks.delete(lock);
    raw.close();
  };
  const lock: Closable = { close, [Symbol.dispose]: close };
  locks.add(lock);
  return lock;
}
export async function lockFile(file: string): Promise<Closable | null> { return kept(await later(() => addon().lockFile(file))); }
export async function holdInstance(id: string, onLaunch: () => void): Promise<Closable | null> {
  return kept(await later(() => only('holdInstance')(id, onLaunch)));
}
export function folderHeld(folder: string): Promise<boolean> { return later(() => only('folderHeld')(folder)); }
export function programsNamed(name: string): Promise<string[]> { return later(() => only('programsNamed')(name)); }
export async function endWithThis(pid: number): Promise<Closable | null> { return kept(await later(() => only('endWithThis')(pid))); }
export async function createCloned(input: HeldFile, dest: string): Promise<{ file: HeldFile; cloned: boolean }> {
  const made = await later(() => addon().createCloned(rawOf(rawFiles, input), dest));
  return { file: new Held(made.file()), cloned: made.cloned() };
}
export function renameNew(from: string, to: string): Promise<void> { return later(() => addon().renameNew(from, to)); }
export function writeUserOnly(file: string, bytes: Uint8Array): Promise<void> { return later(() => addon().writeUserOnly(file, buffer(bytes))); }
export function privateDir(folder: string): Promise<void> { return later(() => addon().privateDir(folder)); }
export function swapPaths(file: string, temporary: string): { prepared: string; displaced: string } {
  const [prepared = '', displaced = ''] = ask(() => addon().swapPaths(file, temporary));
  return { prepared, displaced };
}

// --------------------------------------------------------------------------------------------------------------- terminals

class Pty implements NativePty {
  readonly #raw: RawPty;
  readonly pid: number;
  readonly tree: ProcessTree;
  readonly output: Socket;
  readonly input: Socket;
  readonly exited: Promise<number | null>;
  constructor(raw: RawPty) {
    this.#raw = raw;
    this.pid = raw.pid();
    this.tree = new Tree(raw.tree(), this.pid);
    const made: Socket[] = [];
    const [output, input, code] = owned(() => { this.tree.close(); }, made, () => {
      const read = socket(raw.output(), { readable: true, writable: false });
      made.push(read);
      const write = socket(raw.input(), { readable: false, writable: true });
      made.push(write);
      const ended = Promise.withResolvers<number | null>();
      ask(() => raw.watch((status) => { ended.resolve(status ?? null); }));
      return [read, write, ended.promise] as const;
    });
    this.output = output;
    this.input = input;
    input.on('error', () => {});
    const read = new Promise<void>((resolve) => { output.once('close', () => { resolve(); }); });
    this.exited = Promise.all([code, read]).then(([ended]) => {
      this.input.destroy();
      return ended;
    });
  }
  resize(cols: number, rows: number): void { ask(() => this.#raw.resize(cols, rows)); }
  close(): void {
    this.tree.close();
    this.output.destroy();
    this.input.destroy();
  }
  [Symbol.dispose](): void { this.close(); }
}

export async function openPty({ file, args = [], cwd, env, cols, rows }: PtyOptions): Promise<NativePty> {
  return new Pty(await later(() => addon().openPty({ file, args: [...args], cwd, env: changes(env), cols, rows })));
}

// ------------------------------------------------------------------------------------------------------------------ system

export async function graphicsCards(): Promise<GraphicsCard[]> {
  return (await later(() => addon().graphicsCards())).map((card) => ({ ...card, freeMb: card.freeMb ?? null }));
}
export function availableVramMb(): Promise<number | null> { return later(() => addon().availableVramMb()); }
export function cardUse(pid: number, overMs: number): Promise<{ percent: number; memory: number } | null> { return later(() => addon().cardUse(pid, overMs)); }
/** Off Windows no drive has a letter. */
export function isRemoteDrive(letter: string): boolean { return addon().isRemoteDrive?.(letter) ?? false; }
export async function readUserPath(key: string): Promise<UserPathValue | null> {
  const found = await later(() => only('readUserPath')(key));
  return found && { text: found.text, kind: found.expand ? 'expand' : 'plain' };
}
export async function changeUserPath(key: string, seen: UserPathValue | null, { text, kind }: UserPathValue): Promise<boolean> {
  // On its way to the addon a broken character would become another one.
  if (!text.isWellFormed()) throw new NativeError('InvalidInput', 'the user PATH is not valid text');
  return later(() => only('changeUserPath')(key, seen && { text: seen.text, expand: seen.kind === 'expand' }, text, kind === 'expand'));
}
export function userLanguage(): string | null { return addon().userLanguage?.() ?? null; }
export function notificationState(): number { return ask(() => only('notificationState')()); }
export function fullScreenInFront(): boolean { return addon().fullScreenInFront?.() ?? false; }
export function frontWindow(ownPid: number): FrontWindow | null {
  const found = addon().frontWindow?.(ownPid);
  if (!found) return null;
  if (found.length < 8) return { own: true };
  const rect = ([left = 0, top = 0, right = 0, bottom = 0]: number[]) => ({ left, top, right, bottom });
  return { own: false, window: rect(found.slice(0, 4)), monitor: rect(found.slice(4)) };
}
