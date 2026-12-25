// One small file kept whole in memory: settings, projects, groups. `now` answers at once; a change goes to the disk before
// anyone hears of it, so what is in memory was saved. Before a change the file is looked at, and read again when someone
// else wrote it, so a change never goes over words it did not see.
import { statSync } from 'node:fs';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { type Disk, missing, replaceFile, retryBusy, writeFault } from '../lib/files.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import type { Codec } from '../shared/codec/codec.ts';
import { decode, encodePretty } from '../shared/codec/json.ts';
import type { Kept, KeptByProject } from '../contract/store.ts';
import { fault, isFault, readFault, utf8 } from './fault.ts';
import { stampOf } from './list.ts';
import { type Stamp, stampFrom } from './plain.ts';
import { saidOnce } from './scan.ts';

// The eight waits total 900 ms, but Windows can resume a retry much later on a busy disk.
const READ_RETRY_MS = 1_000;

/**
 * Reads a small JSON file, waiting for one another program holds for a moment: undefined when there is none, the store's
 * `Fail` when it cannot be read or is not what it should be. A field said twice is damage: which of the two would count?
 */
export const readKept = async <T>(path: string, codec: Codec<T>): Promise<T | undefined> => {
  try {
    const until = performance.now() + READ_RETRY_MS;
    const bytes = await retryBusy(() => {
      if (performance.now() >= until) throw fault('read');
      return readFile(path);
    });
    saidOnce(bytes);
    return decode(codec, utf8(bytes));
  } catch (e) {
    if (missing(e)) return undefined;
    throw readFault(e);
  }
};
/** Writes a file for people and tools to read, making its folder when it is the first of it. */
export const writeKept = async <T>(disk: Disk, path: string, codec: Codec<T>, value: T): Promise<void> => {
  const text = encodePretty(codec, value);
  await mkdir(dirname(path), { recursive: true }).catch((e: unknown) => {
    throw writeFault(e);
  });
  await replaceFile(disk, path, text);
};

/** Copies a damaged file under another name, once. Throws the fault of a copy that could not be made. */
export const setAside = async (disk: Disk, path: string, copy: string): Promise<void> => {
  if (await stat(copy).then(() => true, () => false)) return;
  const bytes = await readFile(path).catch((e: unknown) => {
    throw readFault(e);
  });
  await replaceFile(disk, copy, bytes);
};

/** How long `now` believes what it last saw of the file. */
const SEEN_MS = 50;
/** A file another program holds is looked at again after this, then less often. */
const AGAIN_MS = 500;
const AGAIN_AT_MOST_MS = 10_000;
const stampNow = (path: string): Stamp | undefined | null => {
  try {
    const found = statSync(path, { bigint: true, throwIfNoEntry: false });
    return found && stampFrom(found);
  } catch {
    return null;
  }
};

export interface KeptOptions<T> {
  path: string;
  /** One change at a time under this key. */
  locks: KeyedMutex;
  key?: string;
  /** What the file says; undefined when there is none. Throws the fault of one that cannot be read. */
  read(): Promise<T | undefined>;
  write(value: T): Promise<void>;
  none(): T;
  /** What `now` answers while the file cannot be read; without it, what a missing file means. */
  unreadable?(error: unknown): T;
  /** What to return immediately on a changed stamp. Undefined lets the stamp check run in the background. */
  meanwhile?(value: T): T | undefined;
  /**
   * Given when a change may go over a file that is damaged; it runs before the first write over it and may throw to refuse. By
   * default the change is refused: what the file held may matter. A file that is only held by another program is never
   * written over.
   */
  overDamage?(): Promise<void>;
  /** Runs with the lock held before a change looks at the file. */
  before?(): Promise<void>;
  /** The file was read again or written. */
  took?(value: T): void;
}
export interface KeptFile<T> extends Kept<T> {
  /** As the contract says; the change may also wait for something before it answers, and the next one waits for it. */
  change(change: (now: T) => T | Promise<T>): Promise<T>;
  /** What the file says, read again if it changed. Throws when it cannot be read, where `now` answers a safe value. */
  checked(): Promise<T>;
  /** Looks at the file no more by itself: the store is closing. */
  stop(): void;
  /** The same work for who already holds the lock. */
  readonly inside: {
    look(again?: boolean): Promise<void>;
    /** What the last look found, or its error. */
    value(): T;
    put(next: T): Promise<void>;
  };
}

export const keptFile = async <T>(o: KeptOptions<T>): Promise<KeptFile<T>> => {
  const { path, locks, key = path } = o;
  let value = o.none();
  let stamp: Stamp | undefined;
  let error: unknown;
  let read = false;
  let stopped = false;
  /** Another program wrote the file, and it was not read yet. */
  let behind: T | undefined;
  let seen = -Infinity;
  let again: NodeJS.Timeout | undefined;
  let wait = AGAIN_MS;

  const lookLater = (): void => {
    clearTimeout(again);
    if (!isFault(error, 'read')) wait = AGAIN_MS;
    else if (!stopped) {
      again = setTimeout(() => void locks.run(key, () => look()), wait);
      again.unref();
      wait = Math.min(2 * wait, AGAIN_AT_MOST_MS);
    }
  };
  const look = async (anew = false, left = 3): Promise<void> => {
    const at = await stampOf(path);
    if (read && !anew && behind === undefined && error === undefined && at === stamp) return;
    try {
      value = (await o.read()) ?? o.none();
      error = undefined;
    } catch (e) {
      error = e;
      value = (o.unreadable ?? o.none)(e);
    }
    [stamp, read] = [at, true];
    // Reading can write: words of an older Faber, a move that was cut. Then what counts is the file as it is after that.
    if (left && error === undefined && (await stampOf(path)) !== at) return look(true, left - 1);
    behind = undefined;
    lookLater();
    o.took?.(value);
  };
  const now = (): T => {
    // Who holds the lock is looking at the file or writing it.
    if (!stopped && behind === undefined && !isFault(error, 'read') && !locks.busy(key) && (path === key || !locks.busy(path)) && performance.now() - seen >= SEEN_MS) {
      seen = performance.now();
      const cautious = o.meanwhile?.(value);
      if (cautious === undefined) {
        void locks.run(path, async () => {
          if ((await stampOf(path)) === stamp || stopped) return;
          if (path === key) await look();
          else await locks.run(key, () => look());
        });
      } else if (stampNow(path) !== stamp) {
        // Automatic permissions need the first stamp check synchronously. Only metadata, at most once per SEEN_MS.
        behind = cautious;
        void locks.run(key, () => look());
      }
    }
    return behind === undefined ? value : behind;
  };
  const put = async (next: T): Promise<void> => {
    if (isFault(error, 'corrupt')) await o.overDamage?.();
    await o.write(next);
    [value, error, stamp] = [next, undefined, await stampOf(path)];
    o.took?.(value);
  };
  const current = (): T => {
    if (error !== undefined) throw error;
    return value;
  };
  await locks.run(key, () => look());
  return {
    now,
    stop() {
      stopped = true;
      clearTimeout(again);
    },
    checked: () =>
      locks.run(key, async () => {
        await look();
        return current();
      }),
    change(change) {
      // A change queued behind recovery shares its read budget, even if the file opens before it gets the lock.
      const blocked = isFault(error, 'read') ? error : undefined;
      const until = performance.now() + READ_RETRY_MS;
      return locks.run(key, async () => {
        if (error !== blocked && isFault(error, 'read')) throw error;
        if (blocked && performance.now() >= until) throw blocked;
        if (o.before) {
          await o.before();
          if (blocked && performance.now() >= until) throw blocked;
        }
        await look();
        if (blocked && performance.now() >= until) throw blocked;
        if (error !== undefined && !(o.overDamage && isFault(error, 'corrupt'))) throw error;
        const next = await change(value);
        if (next !== value) await put(next);
        return value;
      });
    },
    inside: { look, put, value: current },
  };
};

/** A file with a record for each project, read when asked: only the project at work needs its own. */
export interface ByProject<T> extends KeptByProject<T> {
  /** Changes the whole file, whose object the change may alter; false writes nothing. */
  changeAll(change: (all: Record<string, T>) => boolean): Promise<void>;
}
export interface ByProjectOptions<T> {
  disk: Disk;
  locks: KeyedMutex;
  path: string;
  codec: Codec<Record<string, T>>;
  none(): T;
  /** A record like this one is not kept at all. */
  empty?(value: T): boolean;
}
export const byProject = <T>({ disk, locks, path, codec, none, empty = () => false }: ByProjectOptions<T>): ByProject<T> => {
  const all = async (): Promise<Record<string, T>> => (await readKept(path, codec)) ?? {};
  const of = (records: Record<string, T>, project: string): T => (Object.hasOwn(records, project) ? records[project]! : none());
  const changeAll: ByProject<T>['changeAll'] = (change) =>
    locks.run(path, async () => {
      const records = await all();
      if (change(records)) await writeKept(disk, path, codec, records);
    });
  return {
    changeAll,
    checked: async (project) => of(await all(), project),
    // A record nobody can read approves nothing and remembers nothing.
    read: async (project) => of(await all().catch(() => ({})), project),
    async change(project, change) {
      let next = none();
      await changeAll((records) => {
        const before = of(records, project);
        next = change(before);
        if (next === before) return false;
        if (empty(next)) delete records[project];
        else records[project] = next;
        return true;
      });
      return next;
    },
  };
};
