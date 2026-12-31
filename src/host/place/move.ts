// Moving Faber to another place, from the request to the last step. The place file (src/lib/place.ts) is what counts: until it
// names the new place Faber opens in the old one, and from then on in the new one. Nothing of the old place is changed or deleted.
import { readFile, statfs } from 'node:fs/promises';
import { dirname, join, parse } from 'node:path';
import { apart, type Asked, inPlace, layoutOf, type OldPlace, type Outcome, placeNow, PROGRAM_LIST, samePlace, savePlace, type Stopped, defaultData } from '../../lib/place.ts';
import { plainFs } from '../../lib/plain_fs.ts';
import { openRoot } from '../../native/index.ts';
import { Fail } from '../../shared/failure.ts';
import { CHOICE_FILE, ownsExternalRoot } from '../../store/storage.ts';
import { removeEntry } from '../../store/removal.ts';
import { CACHES, CopyError, copyParts, isThere, type Maps, type Part, settle, sizeOf } from './copy.ts';
import { repoint, rewrite } from './rewrite.ts';
import { free, makeHome } from './target.ts';

const { readdir } = plainFs.promises;

export interface Where { config: string; local: string }
const PROGRAM = 'faber.exe';
/** What a disk keeps free after a move, so that Faber can work there. */
const SPARE = 500_000_000;

/** The folders on other drives where new copies and tools went before Faber itself could move. */
async function storageOf(data: string): Promise<string[]> {
  let said: { roots?: unknown };
  try {
    said = JSON.parse(await readFile(join(dirname(data), CHOICE_FILE), 'utf8')) as { roots?: unknown };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Blocked('failed', CHOICE_FILE);
  }
  const roots = Array.isArray(said.roots) ? said.roots.filter((root): root is string => typeof root === 'string') : [];
  // A drive that is away may hold the only copy of somebody's work.
  for (const root of roots) if (!(await ownsExternalRoot(data, root))) throw new Blocked('failed', root);
  return roots;
}
const SHELVES = ['plugin/skills', 'plugins', 'runtimes', 'servers', 'disabled', 'removed', 'replacements'];
/** What of a storage folder goes to the new data folder. A tool there counts when its record says so. */
async function storageParts(data: string, to: string, root: string): Promise<Part[]> {
  const parts: Part[] = [];
  for (const name of await readdir(join(root, 'copies')).catch(() => [])) {
    // The names with a point are what a removal left (src/projects/project/copy.ts).
    if (name.startsWith('.')) continue;
    if (await isThere(join(data, 'copies', name))) throw new Blocked('failed', join(root, 'copies', name));
    parts.push({ from: join(root, 'copies', name), to: join(to, 'copies', name) });
  }
  for (const shelf of SHELVES) {
    for (const name of await readdir(join(root, 'tools', shelf)).catch(() => [])) {
      const record = await readFile(join(data, 'tools', 'locations', `${name}.json`), 'utf8').then((text) => JSON.parse(text) as unknown, () => undefined);
      if (typeof record === 'string' && samePlace(dirname(record), root)) parts.push({ from: join(root, 'tools', shelf, name), to: join(to, 'tools', shelf, name) });
    }
  }
  return parts;
}

/** Why a move cannot go on, for the person. */
export class Blocked extends Error {
  readonly why: Stopped;
  constructor(why: Stopped, detail = '') {
    super(detail);
    this.why = why;
  }
}

export interface Moving { parts: Part[]; maps: Maps; leaves: Omit<OldPlace, 'bytes'> }
/** Everything a move takes, in the order it is copied. `program`: the folder of the program that goes along. */
export async function movingOf({ config, local }: Where, data: string, asked: Asked, program: string | undefined): Promise<Moving> {
  const [from, to] = [layoutOf(data, config, local), layoutOf(asked.data, config, local)];
  const roots = await storageOf(data);
  const parts = (await Promise.all(roots.map((root) => storageParts(data, asked.data, root)))).flat();
  // A tool kept on another drive takes the place of one left behind under its name.
  const taken = (shelf: string): ReadonlySet<string> => new Set(parts.filter((part) => samePlace(dirname(part.to), join(asked.data, 'tools', shelf))).map((part) => part.from.split(/[\\/]/).at(-1) ?? ''));
  if (roots.length > 0) for (const shelf of SHELVES) parts.push({ from: join(data, 'tools', shelf), to: join(asked.data, 'tools', shelf), skip: taken(shelf) });
  const main: Part = { from: from.data, to: to.data, skip: CACHES };
  parts.push(...(roots.length === 0 ? [main] : await besideShelves(main)));
  parts.push({ from: from.chat, to: to.chat }, { from: from.window, to: to.window, skip: CACHES });
  if (program !== undefined && asked.program !== undefined) parts.push({ from: program, to: asked.program });
  const maps: Maps = [
    ...roots.flatMap((root): [string, string][] => [[join(root, 'copies'), join(to.data, 'copies')], [join(root, 'tools'), join(to.data, 'tools')]]),
    [from.chat, to.chat], [from.data, to.data],
    ...(program !== undefined && asked.program !== undefined ? [[program, asked.program] as [string, string]] : []),
  ];
  const custom = !samePlace(data, defaultData(config));
  const paths = [from.data, from.chat, ...(custom ? [from.window, from.compiled, ...(from.updates ? [from.updates] : [])] : [dirname(from.window)]), ...(roots.length ? [join(dirname(data), CHOICE_FILE), ...roots] : [])];
  return { parts, maps, leaves: { folder: from.folder, paths, ...(program !== undefined && asked.program !== undefined && { program }) } };
}
/** The data folder without the shelves of `tools`, which are listed one by one, nor the records of what was elsewhere. */
async function besideShelves(main: Part): Promise<Part[]> {
  const tops = new Set(SHELVES.map((shelf) => shelf.split('/')[0] ?? ''));
  return [
    { ...main, skip: new Set([...CACHES, 'tools']) },
    { from: join(main.from, 'tools'), to: join(main.to, 'tools'), skip: new Set([...tops, 'locations']) },
    { from: join(main.from, 'tools', 'plugin'), to: join(main.to, 'tools', 'plugin'), skip: new Set(['skills']) },
  ];
}

/** The free bytes of the disk that holds `path`, which may not be there yet. */
export async function freeAt(path: string): Promise<number> {
  for (let at = path; ; at = dirname(at)) {
    try {
      const { bavail, bsize } = await statfs(at);
      return bavail * bsize;
    } catch (error) {
      if (dirname(at) === at) throw error;
    }
  }
}
export interface Plan { files: number; bytes: number; free: number; enough: boolean }
export async function planOf(where: Where, data: string, asked: Asked, program: string | undefined, signal?: AbortSignal): Promise<Plan> {
  const { parts } = await movingOf(where, data, asked, program);
  // The program may go to another disk than the data (back to the default ones, it never does; a disk is asked once each).
  const { files, bytes, room } = await sizeOf(parts, signal);
  const space = await freeAt(asked.data);
  return { files, bytes, free: space, enough: space >= room + SPARE };
}

/** `bytes` of `total`; while it finishes they count files. */
export interface Progress { stage: 'counting' | 'copying' | 'finishing'; bytes: number; total: number; files: number }
export interface Run extends Where {
  signal: AbortSignal;
  show: (progress: Progress) => void;
  now?: () => number;
  /** Milliseconds Windows gets to write everything; a test needs none. */
  wait?: number;
  /** Makes the folders; a test starts no program of Windows. */
  make?: typeof makeHome;
}

/** Deletes what a move that did not end wrote. Before it began there was nothing under these names. What cannot go, or lies on a
 * disk that is away by now, is answered: it waits with the old places. */
async function clear(where: Where, { data, program }: Asked, id: string | undefined, bytes: number): Promise<OldPlace[]> {
  const to = layoutOf(data, where.config, where.local);
  const paths = [to.data, to.chat, to.window, ...(program === undefined ? [] : [program])];
  if (id === undefined) {
    // Cut before it wrote anything: at most empty folders.
    for (const path of paths) await plainFs.promises.rmdir(path).catch(() => {});
    return [];
  }
  const left: OldPlace = { folder: to.folder, paths, bytes, id };
  try {
    if ((await whereIs(left, where.config)) === 'away') return [left];
    // The data last: by it the disk is known again.
    for (const path of [...paths].reverse()) {
      // A large tree takes more than one go.
      for (let tries = 60; await isThere(path); tries--) {
        await removeEntry(path, 10_000).catch((error: unknown) => {
          if (tries === 0) throw error;
        });
      }
    }
    return [];
  } catch {
    return [left];
  }
}

const stopOf = (error: unknown, signal: AbortSignal): { stopped: Stopped; detail?: string } => {
  if (signal.aborted) return { stopped: 'cancelled' };
  if (error instanceof Blocked) return { stopped: error.why, ...(error.message && { detail: error.message }) };
  const code = (error as { code?: unknown } | null)?.code;
  const path = error instanceof CopyError ? error.path : undefined;
  if (code === 'ENOSPC') return { stopped: 'space' };
  if (path !== undefined && ['EBUSY', 'EPERM', 'EACCES'].includes(String(code))) return { stopped: 'busy', detail: path };
  return { stopped: 'failed', detail: [path, error instanceof Error ? error.message : String(error)].filter(Boolean).join(': ') };
};

/**
 * Runs the move the place file asks for. Answers how it ended; whatever happens, the place file names a place that is whole.
 * `program`: the folder of the program that runs.
 */
export async function runMove(run: Run, program: string): Promise<Outcome> {
  const { config, signal, show, now = Date.now } = run;
  const at = Math.floor(now() / 1000);
  const { move, ...file } = placeNow(config);
  if (!move) return { at };
  const asked: Asked = { data: move.data, ...(move.program !== undefined && { program: move.program }) };
  const ended = async (outcome: Outcome, rest: OldPlace[] = []): Promise<Outcome> => {
    await savePlace(config, { ...file, last: outcome, ...(rest.length > 0 && { old: [...(file.old ?? []), ...rest] }) });
    return outcome;
  };
  if (move.begun) {
    // The last start was cut in the middle: a power cut, or somebody ended Faber. What it wrote is no use any more.
    return ended({ at, stopped: 'interrupted' }, await clear(run, asked, move.begun === true ? undefined : move.begun, 0));
  }
  if (!(await free(asked.data, asked.program, run))) return ended({ at, stopped: 'taken' });
  await savePlace(config, { ...file, move: { ...asked, begun: true } });
  let begun: string | undefined;
  const done = { bytes: 0, files: 0 };
  try {
    show({ stage: 'counting', bytes: 0, total: 0, files: 0 });
    const { parts, maps, leaves } = await movingOf(run, file.data, asked, asked.program === undefined ? undefined : program);
    const size = await sizeOf(parts, signal);
    if ((await freeAt(asked.data)) < size.room + SPARE) throw new Blocked('space');
    const custom = !samePlace(asked.data, defaultData(config));
    if (custom) await (run.make ?? makeHome)(layoutOf(asked.data, config, run.local), asked.program);
    await plainFs.promises.mkdir(asked.data, { recursive: true });
    begun = await idOf(asked.data);
    await savePlace(config, { ...file, move: { ...asked, begun } });
    const tell = (): void => show({ stage: 'copying', bytes: done.bytes, total: size.bytes, files: done.files });
    await copyParts({ parts, maps, signal, done: (bytes) => {
      done.bytes += bytes;
      done.files++;
      tell();
    } });
    const finishing = (at: number, total: number): void => show({ stage: 'finishing', bytes: at, total, files: done.files });
    finishing(0, 1);
    await rewrite({ data: asked.data, config, local: run.local, maps, signal, step: finishing, unused: true });
    const to = layoutOf(asked.data, config, run.local);
    await settle(asked.data, [to.chat, to.window, ...(asked.program === undefined ? [] : [asked.program])], { signal, ...(run.wait !== undefined && { wait: run.wait }) });
    signal.throwIfAborted();
    const { program: _was, fresh: _fresh, ...kept } = file;
    // Only the data moved: the program is where it runs now, whatever an earlier move wrote down.
    const next = asked.program ?? (file.program === undefined ? undefined : program);
    const id = await idOf(file.data);
    await savePlace(config, {
      ...kept, data: asked.data, ...(next !== undefined && { program: next }),
      finish: { maps: maps.map(([from, to]) => [from, to]) },
      old: [...(file.old ?? []), { ...leaves, bytes: size.bytes, id }],
      last: { at },
    });
    return { at };
  } catch (error) {
    const outcome = { at, ...stopOf(error, signal) };
    // The new place is never named when this fails too: the next start clears it.
    return ended(outcome, await clear(run, asked, begun, done.bytes));
  }
}

const idOf = async (folder: string): Promise<string> => {
  const root = await openRoot(folder);
  root.close();
  return Buffer.from(root.identity).toString('hex');
};

/** The steps after the place changed. Each may be done twice, so a cut one goes on at the next start. */
export async function finishMove({ config, local }: Where, system: (program: string) => Promise<void>): Promise<void> {
  const file = placeNow(config);
  if (!file.finish) return;
  if (file.finish.rewrite) await rewrite({ data: file.data, config, local, maps: file.finish.maps });
  await repoint(file.data, apart(file.data, config), file.finish.maps);
  if (file.program !== undefined) await system(file.program);
  const { finish: _finish, ...rest } = file;
  await savePlace(config, rest);
}

/** Says that Faber's folder is now called something else, such as after a drive got another letter. `running`: the program's folder. */
export async function adoptPlace(where: Where, data: string, running: string): Promise<void> {
  const { data: before, fresh: _fresh, move: _move, ...file } = placeNow(where.config);
  const [from, to] = [layoutOf(before, where.config, where.local), layoutOf(data, where.config, where.local)];
  const was = file.program;
  // It lies beside the data only when it came along.
  const along = was !== undefined && inPlace(was, from.folder) ? join(to.folder, was.slice(from.folder.length)) : was;
  const program = along === undefined || (await isThere(join(along, PROGRAM))) ? along : running;
  const maps: [string, string][] = [[from.chat, to.chat], [from.data, to.data], ...(was !== undefined && program !== undefined && !samePlace(was, program) ? [[was, program] as [string, string]] : [])];
  await savePlace(where.config, { ...file, ...(program !== undefined && { program }), data, ...(samePlace(before, data) ? {} : { finish: { maps, rewrite: true } }) });
}

/**
 * Deletes one old place. What is in use stays, with the record, for another try. Answers what could not go.
 * Never touches a folder that holds, or lies in, the place in use.
 */
export async function removeOld({ config, local }: Where, running: string, stopped: () => boolean = () => false): Promise<string[]> {
  const file = placeNow(config);
  if (file.finish || file.move) throw new Blocked('busy');
  const now = layoutOf(file.data, config, local);
  const live = [now.data, now.chat, now.window, now.compiled, running, ...(file.program === undefined ? [] : [file.program])];
  const left: string[] = [];
  const kept: OldPlace[] = [];
  let away = false;
  for (const old of file.old ?? []) {
    const before = left.length;
    const at = await whereIs(old, config);
    if (at === 'away') {
      away = true;
      kept.push(old);
      continue;
    }
    // The data last: by it the disk is known again.
    for (const path of at === 'gone' ? [] : [...old.paths].reverse()) {
      if (path === old.paths[0] && left.length > before) break;
      if (live.some((place) => inPlace(place, path) || inPlace(path, place))) continue;
      await gone(path, stopped).catch(() => void left.push(path));
    }
    if (at !== 'gone' && old.program !== undefined && left.length === before && !live.some((place) => inPlace(place, old.program ?? '') || inPlace(old.program ?? '', place))) {
      await removeProgram(old.program).catch(() => void left.push(old.program ?? ''));
    }
    if (left.length > before) kept.push(old);
    // The folder that held it all goes when nobody else put anything there.
    else if (!old.paths.includes(old.folder)) await plainFs.promises.rmdir(old.folder).catch(() => {});
  }
  const { old: _old, ...rest } = placeNow(config);
  await savePlace(config, { ...rest, ...(kept.length > 0 && { old: kept }) });
  if (away && left.length === 0) throw new Fail('error.place.oldAway');
  return left;
}
/** Whether an old place can be deleted: its disk may be away, or another one may have its letter. `gone`: only names are left. */
async function whereIs({ paths: [data], id }: OldPlace, config: string): Promise<'there' | 'gone' | 'away'> {
  if (data === undefined || id === undefined) return 'there';
  if (!(await isThere(parse(data).root))) return 'away';
  if (await isThere(data)) return (await idOf(data).catch(() => '')) === id ? 'there' : 'away';
  // On the person's own disk what lies beside it is Faber's for certain.
  return apart(data, config) ? 'gone' : 'there';
}
async function gone(path: string, stopped: () => boolean): Promise<void> {
  while (await isThere(path)) {
    if (stopped()) throw new Error('Faber closes');
    try {
      await removeEntry(path, 3_000);
    } catch (error) {
      // Only a tree too large for one go is worth another.
      if ((error as { code?: string }).code !== 'TimedOut') throw error;
    }
  }
}
/** Only what an installer put there: a person may keep files of their own in the folder. */
async function removeProgram(folder: string): Promise<void> {
  const { readFile, rmdir, unlink } = plainFs.promises;
  const list = join(folder, PROGRAM_LIST);
  const names = (await readFile(list, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  })).split(/\r?\n/).filter((name) => name !== '' && !name.split(/[\\/]/).includes('..') && !/^[\\/]|:/.test(name));
  // The program first: while it runs nothing of it goes.
  const [first, rest] = [names.filter((name) => /faber\.exe$/i.test(name)), names.filter((name) => !/faber\.exe$/i.test(name))];
  const folders = new Set<string>();
  for (const name of [...first, ...rest.filter((one) => join(folder, one) !== list), PROGRAM_LIST]) {
    const path = join(folder, name);
    await unlink(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    for (let at = dirname(path); inPlace(at, folder) && !samePlace(at, folder); at = dirname(at)) folders.add(at);
  }
  for (const at of [...folders].sort((a, b) => b.length - a.length)) await rmdir(at).catch(() => {});
  await rmdir(folder).catch(() => {});
}
