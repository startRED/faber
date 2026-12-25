// What the native addon gives the TypeScript engine: only what Node cannot do itself. `index.ts` implements these over
// `native/` (Rust), which wraps the audited `winproc/` crate. Import the types from here and the functions from `index.ts`.
//
// Rules that hold for everything below:
// - A failure is a `NativeFailure`: `code` is the name of the Rust `ErrorKind` the old engine matched on.
// - Whatever returns a Promise runs off the JavaScript thread. What is not a Promise is one quick system call.
// - Objects with `close()` own a system handle. Close them in a `finally` (or with `using`): Windows refuses to rename or
//   delete some files while a handle is open, and the garbage collector closes a forgotten one only when it likes.
//   Closing twice is fine; using a closed object throws `Closed`. A call already running finishes before the handle goes.
import type { Duplex, Readable, Writable } from 'node:stream';

/** Rust's `ErrorKind` names, plus `Closed` (the object was closed) and `Missing` (the addon could not be loaded). */
export type NativeErrorCode =
  | 'NotFound'
  | 'PermissionDenied'
  | 'AlreadyExists'
  /** Protected files: the file changed since it was read (Rust: `WouldBlock`). */
  | 'WouldBlock'
  | 'InvalidInput'
  | 'InvalidData'
  | 'DirectoryNotEmpty'
  | 'NotADirectory'
  | 'IsADirectory'
  | 'FileTooLarge'
  | 'StorageFull'
  | 'ReadOnlyFilesystem'
  | 'ResourceBusy'
  | 'CrossesDevices'
  | 'BrokenPipe'
  | 'TimedOut'
  | 'UnexpectedEof'
  | 'Unsupported'
  | 'Other'
  | 'Uncategorized'
  | 'Closed'
  | 'Missing'
  | (string & {});

/** Why Faber refuses to open over its own folders; the names of `ui/locales/startup-refusal.json`. */
export type RefusalWhy = 'link' | 'leftover' | 'missing' | 'copied' | 'damaged';

export interface NativeFailure extends Error {
  readonly code: NativeErrorCode;
  /** The system's own number (`GetLastError` on Windows), when the system refused the call. */
  readonly osCode?: number;
  /** Set when a link stands where a real folder or file is needed: the place, as a person writes it. */
  readonly refusal?: { readonly why: RefusalWhy; readonly path: string };
}

export interface Closable {
  close(): void;
  [Symbol.dispose](): void;
}

// ---------------------------------------------------------------------------------------------------------------- processes

/** A process that cannot be mistaken for a later one with the same pid. Compare both fields. */
export interface ProcessIdentity {
  readonly pid: number;
  /** Creation time as the system counts it (100 ns since 1601 on Windows): too large for a number. */
  readonly created: bigint;
}

export interface ProcessInfo extends ProcessIdentity {
  readonly parent: number;
  readonly name: string;
  /** Processor time used, in 100 ns ticks. */
  readonly cpu: number;
  readonly privateBytes: number;
}

/**
 * Changes to the inherited environment: a string sets the variable, null removes it. Names ignore case on Windows, where of two
 * spellings of one name (`{ ...process.env, PATH }` has `Path` too) the last one counts.
 */
export type EnvChanges = Readonly<Record<string, string | null>>;

export interface SpawnOptions {
  /**
   * The executable itself, as an absolute path to a file that exists (`NotFound` otherwise). A path that comes down to a `.cmd` or
   * `.bat` is refused (`InvalidInput`): Windows would run it through a shell.
   */
  readonly file: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly env?: EnvChanges;
  /** Created below normal priority (background readers, project checks). */
  readonly belowNormal?: boolean;
  /** Bytes the whole tree may commit together, set before the process runs. A cap Windows refuses is ignored, as before. */
  readonly memoryCap?: number;
  /** The name of a desktop made with `createDesktop`, for a program whose windows nobody should see. */
  readonly desktop?: string;
  /**
   * When the root process ends, end what it left running, so its output reaches a real end. Default true (what the CLIs
   * always had). False leaves the others alive until `tree.terminate()`, `finish()` or `close()` (what checks had).
   */
  readonly endTreeWithRoot?: boolean;
}

export interface JobAccounting {
  /** Every process ever started in the tree, ended ones included. */
  readonly processes: number;
  readonly cpuSeconds: number;
  readonly writtenBytes: number;
}

/**
 * Everything a process started, held in a job object nothing in it can leave. Closing it or ending Faber in any way ends every
 * process in it. Forgetting it does not: while its root runs it runs on, so close it in a `finally` or hold it with `using`.
 */
export interface ProcessTree extends Closable {
  readonly root: ProcessIdentity;
  /** True once the tree was seen empty; from then on it answers "empty" without asking the system. */
  readonly retired: boolean;
  /** The live processes, root included. Throws when the list cannot be trusted: unknown is never "idle". */
  members(): ProcessIdentity[];
  /** `members` without the root. */
  descendants(): ProcessIdentity[];
  activeCount(): number;
  accounting(): JobAccounting;
  /** The most memory the tree held at once, in bytes. */
  peakMemory(): number;
  setMemoryCap(bytes: number): void;
  /** A hard cap in percent of the whole machine (1 to 100); null lifts it. */
  setCpuCap(percent: number | null): void;
  /** Ends every process now. Does nothing on a closed or retired tree. */
  terminate(): void;
  /** `terminate`, then waits until the system says nothing is left. False when it still is not empty after `withinMs` (5 s). */
  finish(withinMs?: number): Promise<boolean>;
}

/**
 * A running program. It is never ended because nobody refers to it any more: whoever starts one closes it, on every path
 * (`using child = await spawn(...)`, or a `finally`). When `spawn` itself rejects, nothing is left running.
 */
export interface NativeChild extends Closable {
  readonly pid: number;
  readonly tree: ProcessTree;
  /** Real pipes read and written by Node itself, with its usual back-pressure. */
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  /** The root's exit code. Resolves when the root ends, whether or not its output was read. Rejects if closed first. */
  readonly exited: Promise<number>;
  /** Ends the root process only; `tree.terminate()` ends everything. */
  kill(): void;
}

export interface DetachedOptions {
  readonly file: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly env?: EnvChanges;
  /**
   * Windows only, instead of `args`: the rest of the command line exactly as written, for a program with quoting rules of its own
   * (`cmd /c start`). Nothing is quoted or escaped here: the caller checks every piece it puts in. `InvalidInput` with a zero byte,
   * a line end, or `args` beside it.
   */
  readonly verbatim?: string;
}

export interface ProcessApi {
  /** Starts an executable suspended inside its own job, and lets it run only once it is held and known. Never a shell. */
  spawn(options: SpawnOptions): Promise<NativeChild>;
  /** Starts a program that outlives Faber, with no console, standard streams or inherited handles. */
  spawnDetached(options: DetachedOptions): Promise<void>;
  processes(): Promise<ProcessInfo[]>;
  /**
   * Private resident bytes of each exact process, in order. Fails as a whole when one ended or the counter is missing
   * (older Windows), as the worker sampler expects; fall back to `processes()` then.
   */
  residentBytes(identities: readonly ProcessIdentity[]): Promise<number[]>;
  /** Ends programs (full paths) that were running before this process started. Returns how many. Self-update only. */
  endPrograms(paths: readonly string[]): Promise<number>;
  /** A desktop of this name, kept while the object is open. Windows only. */
  createDesktop(name: string): Closable;
  /** Holds the PC's one build budget (a named semaphore), making it with `tokens` when nobody holds it. */
  openBuildBudget(name: string, tokens: number): Closable;
  /**
   * Takes the place of "the Faber that is open" where Faber 2.0 looks for it: the mutex `<id>-sim` and a hidden window, class
   * `<id>-sic`, title `<id>-siw`. Null while another program has it. Held until `close()` or the end of this process, also when
   * forgotten. `onLaunch` is called when a second start wants to see Faber; nothing it sent comes along. Windows only.
   */
  holdInstance(id: string, onLaunch: () => void): Promise<Closable | null>;
  /**
   * Whether a program holds `folder` so that nobody may delete it, as every 2.0 does with its data folder until its process
   * ends. A terminal that stands in the folder does it too: ask `programsNamed` as well. Windows only.
   */
  folderHeld(folder: string): Promise<boolean>;
  /** The full paths of the other programs that run under this file name, empty for one that cannot be asked. Windows only. */
  programsNamed(name: string): Promise<string[]>;
  /** Ends the child process `pid`, and only it, when this process ends, however that happens. Windows only. */
  endWithThis(pid: number): Promise<Closable | null>;
  /** Puts the calling thread in background mode for good: for a worker of its own, never the main thread. */
  backgroundThread(): void;
  /** The calling thread's priority, as Windows reports it. */
  threadPriority(): number;
}

// ---------------------------------------------------------------------------------------------------------- command channel

export interface PipeConnection {
  readonly socket: Duplex;
  /**
   * The client runs inside a tree this process started (`spawn` or `openPty`), however deep. Also true when that cannot be
   * asked: in doubt, a client is held to an AI's limits. False proves nothing: a program in the tree can have Windows itself
   * start another one outside it (WMI, a scheduled task). Build no permission on it.
   */
  readonly inOwnTree: boolean;
}

export interface PipeApi {
  /**
   * Serves a named pipe (`\\.\pipe\...`) only the signed-in user may open. Clients of another account, of a lower integrity
   * or in a sandbox are dropped before `onClient`. Rejects (`PermissionDenied`) when the name is already served.
   */
  listenUserPipe(name: string, onClient: (client: PipeConnection) => void): Promise<Closable>;
  /** Connects, waiting up to 2 s for a free instance, and refuses (`PermissionDenied`) a server that is not the user's. */
  connectUserPipe(name: string): Promise<Duplex>;
}

// ----------------------------------------------------------------------------------------------------------- protected files

export interface FileMetadata {
  readonly size: number;
  /** Nanoseconds since 1970, so Cargo's file times survive a copy. */
  readonly modifiedNs: bigint;
  readonly readOnly: boolean;
}

/** What rewind compares to know whether a file is still the one it saved. All opaque bytes, stored as they are. */
export interface Capture {
  /** Identity plus size and change times. */
  readonly fingerprint: Buffer;
  /** Fingerprint plus the volume's change-journal number; null where there is none, and then nothing may be reused. */
  readonly token: Buffer | null;
  readonly size: number;
}

/** One open file. Every answer is about the held file, even if its name now leads elsewhere. */
export interface HeldFile extends Closable {
  metadata(): Promise<FileMetadata>;
  /** Up to `length` bytes from `position`; fewer only at the end of the file. */
  read(position: number, length: number): Promise<Buffer>;
  /**
   * The file from its start, at most `limit` bytes, checking the fingerprint around every block: `WouldBlock` when it
   * changed. Pass the limit plus one to notice a file that is too large.
   */
  readStable(fingerprint: Uint8Array, limit: number): Promise<Buffer>;
  /** Writes all of `bytes` at `position`. */
  write(position: number, bytes: Uint8Array): Promise<void>;
  /** Copies at most `limit` bytes from the start of this file to the start of `to`; returns how many. */
  copyTo(to: HeldFile, limit: number): Promise<number>;
  /** Flushes contents and metadata to the disk. */
  sync(): Promise<void>;
  setReadOnly(readOnly: boolean): Promise<void>;
  setModified(ns: bigint): Promise<void>;
  /** Volume and file number: the same through renames. */
  identity(): Promise<Buffer>;
  fingerprint(): Promise<Buffer>;
  capture(): Promise<Capture>;
  /** Owner, group and access list (a security descriptor on Windows), as rewind stores and puts back. */
  protection(): Promise<Buffer>;
  /** Room taken on the disk. */
  allocated(): Promise<number>;
  /** Last change of any kind, renames and restored write times included, in milliseconds since 1970. */
  changedAtMs(): Promise<number>;
  /** The long, normalized path of the held file; null where the system does not say. */
  resolvedPath(): Promise<string | null>;
  /** False for a file with a second name (hard link), and when that cannot be asked. */
  singleName(): boolean;
}

/** A file and what rewind needs of it, from one trip off the JavaScript thread. The caller closes `file`. */
export interface CapturedFile extends Capture {
  readonly file: HeldFile;
  readonly protection: Buffer;
}

/** One of the files that `openMany` was asked for. */
export type SeenFile =
  /** The time was over before its turn: it was not opened. */
  | { readonly found: 'late' }
  /** What `openCaptured` would have rejected with. */
  | { readonly found: 'failed'; readonly error: unknown }
  | (Capture & { readonly found: 'open'; readonly protection: Buffer } & Pick<HeldFile, 'resolvedPath'>);

/** Files opened together, in the order they were asked for. The caller closes it. */
export interface ManyFiles extends Closable {
  readonly files: readonly SeenFile[];
  /** Closes all but these, by their place in `files`. */
  keepOnly(which: readonly number[]): void;
  /**
   * What `readStable` says of each of these with the fingerprint and size it was opened with: its bytes, or the error. Each is
   * closed right after, so it is read once.
   */
  read(which: readonly number[]): Promise<({ readonly bytes: Buffer } | { readonly error: unknown })[]>;
}

export type SwapStage = 'prepared' | 'beforeDisplace' | 'displaced' | 'beforeInstall';

/** The file as it must be now: `mutate` changes nothing (`WouldBlock`) otherwise. */
export interface ExpectedFile {
  readonly fingerprint: Uint8Array;
  readonly bytes: Uint8Array;
}

export interface DesiredFile {
  readonly bytes: Uint8Array;
  readonly protection: Uint8Array;
}

export interface CleanupEntry {
  readonly path: string;
  readonly identity: Buffer | null;
}

/**
 * A folder held open with its ancestors. Paths are relative with `/`, never `..`. No link is followed at any step and a
 * file with a second name is refused (`PermissionDenied`).
 */
export interface ProtectedRoot extends Closable {
  /** The canonical path it was opened as. */
  readonly path: string;
  readonly identity: Buffer;
  availableSpace(): Promise<number>;
  openFile(path: string): Promise<HeldFile>;
  /** `openFile`, `capture` and `protection` together, for scans of thousands of files. */
  openCaptured(path: string): Promise<CapturedFile>;
  /**
   * `openCaptured` of each, on threads of this root's own: one trip for all of them. A file larger than `keep` is only looked
   * at, never held open. What has not begun within `within` milliseconds is `late`.
   */
  openMany(paths: readonly string[], limits: { readonly keep: number; readonly within: number }): Promise<ManyFiles>;
  /** Holds the very file `removePreserved` may remove, after its bytes were saved. */
  openRemovable(path: string): Promise<HeldFile>;
  /** Removes the held file. Returns the path instead when another file took its name: that one is kept. */
  removePreserved(path: string, file: HeldFile): Promise<string | null>;
  /** Removes a file of Faber's own private history. Never for a project file. */
  removeOwned(path: string): Promise<void>;
  /** A new file only the user can open; an existing name is `AlreadyExists`. */
  privateCreate(path: string): Promise<HeldFile>;
  privateWrite(path: string, bytes: Uint8Array): Promise<void>;
  /** Renames without ever replacing: `AlreadyExists` when `to` is taken. */
  renameNew(from: string, to: string): Promise<void>;
  /** Atomic replacement of a file of Faber's own private history that is still as expected. */
  replaceOwned(path: string, expected: ExpectedFile, desired: DesiredFile): Promise<void>;
  /**
   * Puts `desired` (null: nothing) where `expected` (null: nothing) is, in the steps rewind journals. `journal` is awaited
   * before the step it names happens; if it rejects, the swap stops there and `mutate` rejects with that same error. The
   * file it gets is closed when it settles. The displaced file stays beside the target for the caller to clean up.
   * `temporary` must start with `.faber-rewind-`.
   *
   * Nothing is undone here. After a failure at `displaced` or `beforeInstall` the file is missing from its name and is only at
   * `swapPaths(path, temporary).displaced`: the caller runs its recovery after every rejected `mutate`, as after a crash.
   */
  mutate(
    path: string,
    expected: ExpectedFile | null,
    desired: DesiredFile | null,
    temporary: string,
    journal: (stage: SwapStage, file: HeldFile) => void | Promise<void>,
  ): Promise<void>;
  // The four below have work to do only on macOS and Linux; on Windows they answer "nothing left".
  finishSwap(path: string, temporary: string): Promise<void>;
  validateSwap(path: string, temporary: string): Promise<void>;
  recoverCleanup(path: string, temporary: string): Promise<string[]>;
  recoverCleanupTree(): Promise<CleanupEntry[]>;
  inspectCleanupTree(): Promise<CleanupEntry[]>;
}

/** Faber's own folders and project memory: a chain of held folders whose names cannot be swapped while it is open. */
export interface MemoryDirectory extends Closable {
  resolvedPath(): Promise<string>;
  /** `volume-high-low` in hexadecimal, as workspace records store it. */
  identity(): Promise<string>;
  /** `create` makes a new file and fails on an existing name; otherwise the file is opened to read. */
  file(name: string, create: boolean): Promise<HeldFile>;
  /** Opened to be replaced: nobody can write in it meanwhile. */
  replacementFile(name: string): Promise<HeldFile>;
  /** Opened to be discarded: nobody can write in it meanwhile. */
  removalFile(name: string): Promise<HeldFile>;
  under(relative: string): Promise<MemoryDirectory>;
  createUnder(name: string): Promise<MemoryDirectory>;
  names(limit: number): Promise<string[]>;
  namesBounded(limit: number): Promise<{ names: string[]; incomplete: boolean }>;
  /** Gives the prepared `file` this name, replacing what has it, in one step. */
  replace(file: HeldFile, target: string): Promise<void>;
  /** The same, but only while nothing has the name. */
  publish(file: HeldFile, target: string): Promise<void>;
  /** Deletes the held file (from `file(name, true)` or `removalFile`). */
  discard(file: HeldFile): Promise<void>;
  /** Moves exactly the recorded folder into another held one, never over anything. */
  relocateDirectory(source: string, destination: MemoryDirectory, target: string, expectedIdentity: string): Promise<void>;
}

/**
 * A folder being removed. On Windows the folder it is in is found once and held: every try is made in that one, whatever its path
 * leads to by then, and nothing in the tree is reached by a path.
 */
export interface Removal extends Closable {
  /**
   * Removes all that will go, past what will not, for `limitMs` at most, on a thread of its own. Rejects with the first refusal (`TimedOut` when there
   * was none), `NotFound` when nothing is there and `NotADirectory` for a file in the folder's place. On other systems it stops
   * at the first refusal, and finds the folder by its path. `quiet`: that thread is behind everything else for the processor and
   * the disk, so on a busy computer it may go far past `limitMs`.
   */
  attempt(limitMs: number, options?: { quiet?: boolean }): Promise<void>;
}

export interface FileApi {
  openRoot(path: string): Promise<ProtectedRoot>;
  /** Opens a folder link by link; `create` makes the missing ones. Windows only: elsewhere `Unsupported`. */
  openMemoryDirectory(root: string, options?: { relative?: string; create?: boolean }): Promise<MemoryDirectory>;
  /** A plain file under `root`, no link followed, no second name. */
  openPlainFile(root: string, path: string): Promise<HeldFile>;
  /** The same, but a second name is allowed: catalog snapshots share files that way. */
  openCatalogFile(root: string, path: string): Promise<HeldFile>;
  /** A regular file at an absolute path; a link in its place is refused (`InvalidInput`). */
  openRegular(path: string): Promise<HeldFile>;
  /** Whether the regular file at `path` has no second name, without opening its contents or keeping anyone out. */
  unlinked(path: string): Promise<boolean>;
  /**
   * Removes a folder and everything in it, or with `keepRoot` (Windows only) everything in it. A link in it is removed, never
   * followed, also when it takes a folder's place while this runs. `path` that is itself a link: the link goes, and `keepRoot`
   * refuses it (`NotADirectory`). Links above `path` are followed: the caller answers for those. Stops at the first thing that
   * will not go. It works on a thread of its own, so it keeps no other call waiting. `InvalidInput` for a path Windows would read as another one (relative, `..`, a final dot or space) or a drive.
   */
  removeTree(path: string, options?: { keepRoot?: boolean }): Promise<void>;
  /** `removeTree` in more than one try. `path` as for `removeTree`; the folder itself need not be there, the one above it must. */
  openRemoval(path: string): Promise<Removal>;
  /**
   * Takes the exclusive lock Faber 2.0 takes on the same file (made when missing, in a folder that exists), without waiting: null
   * while anyone holds it, this process included. Held until `close()` or the end of this process, also when forgotten.
   */
  lockFile(path: string): Promise<Closable | null>;
  /** Makes `dest` new and shares `input`'s blocks with it where the drive can. When not `cloned`, it is empty. */
  createCloned(input: HeldFile, dest: string): Promise<{ file: HeldFile; cloned: boolean }>;
  /** Renames a file or folder without ever replacing anything. */
  renameNew(from: string, to: string): Promise<void>;
  /** A new file whose access list names only the signed-in user, flushed. */
  writeUserOnly(path: string, bytes: Uint8Array): Promise<void>;
  /** Makes a folder only the user can open, or tightens the user's own existing one. */
  privateDir(path: string): Promise<void>;
  /** The names `mutate` uses beside `path`: the prepared file and the displaced one. */
  swapPaths(path: string, temporary: string): { prepared: string; displaced: string };
}

// ---------------------------------------------------------------------------------------------------------------- terminals

export interface PtyOptions {
  /** The shell itself, as an absolute path. */
  readonly file: string;
  readonly args?: readonly string[];
  readonly cwd: string;
  readonly env?: EnvChanges;
  readonly cols: number;
  readonly rows: number;
}

export interface NativePty extends Closable {
  readonly pid: number;
  readonly tree: ProcessTree;
  readonly output: Readable;
  readonly input: Writable;
  resize(cols: number, rows: number): void;
  /** The shell's exit code, null when unknown. Resolves after `output` was read to its end, so read it (or destroy it). */
  readonly exited: Promise<number | null>;
}

export interface PtyApi {
  openPty(options: PtyOptions): Promise<NativePty>;
}

// ------------------------------------------------------------------------------------------------------------------- system

export interface GraphicsCard {
  readonly nvidia: boolean;
  /** NVIDIA's own number without dots (62101 for 621.01); 0 when unknown. */
  readonly driver: number;
  readonly totalMb: number;
  readonly freeMb: number | null;
}

export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The person's own PATH as the registry keeps it. `expand` is the kind whose `%USERPROFILE%` and the like are read when it is used. */
export interface UserPathValue {
  readonly text: string;
  readonly kind: 'plain' | 'expand';
}

export type FrontWindow = { readonly own: true } | { readonly own: false; readonly window: Rect; readonly monitor: Rect };

export interface SystemApi {
  /** The cards with memory of their own. Read once and keep it. */
  graphicsCards(): Promise<GraphicsCard[]>;
  /** The free memory of the NVIDIA card with the least of it. */
  availableVramMb(): Promise<number | null>;
  /** What a program uses of the cards, watched for `overMs`; null when it uses none or Windows does not say. */
  cardUse(pid: number, overMs: number): Promise<{ percent: number; memory: number } | null>;
  isRemoteDrive(letter: string): boolean;
  /** The signed-in user's language (`pt-BR`). */
  userLanguage(): string | null;
  /**
   * The value `Path` of `key` under `HKEY_CURRENT_USER` (`Environment` is the person's own); null only when there is none.
   * Rejects for one that cannot be read, is of another kind or is not valid text (`InvalidData`). A test names a key of its own.
   */
  readUserPath(key: string): Promise<UserPathValue | null>;
  /** Writes it whole, in the kind given, only while it is still `seen`, looked at and written in one call; false when it is not.
   * Like the first engine, it tells no other program: those already open keep the old one. */
  changeUserPath(key: string, seen: UserPathValue | null, value: UserPathValue): Promise<boolean>;
  /** Windows' `QUERY_USER_NOTIFICATION_STATE` number. */
  notificationState(): number;
  /** The window in front; `ownPid` is the process whose windows are Faber's. Null when Windows does not say. */
  frontWindow(ownPid: number): FrontWindow | null;
  /** Whether Windows names a full-screen, game, presentation or store app in front. */
  fullScreenInFront(): boolean;
}

export type NativeApi = ProcessApi & PipeApi & FileApi & PtyApi & SystemApi;
