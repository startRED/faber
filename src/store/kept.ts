// One small file kept whole in memory: settings, projects, groups. `now` answers at once; a change goes to the disk before
// anyone hears of it, so what is in memory was saved. Before a change the file is looked at, and read again when someone
// else wrote it, so a change never goes over words it did not see.
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { type Disk, missing, replaceFile, retryBusy, writeFault } from '../lib/files.ts';
import type { KeyedMutex } from '../lib/mutex.ts';
import type { Codec } from '../shared/codec/codec.ts';
import { decode, encodePretty } from '../shared/codec/json.ts';
import type { Kept, KeptByProject } from '../contract/store.ts';
import { readFault, utf8 } from './fault.ts';
import { stampOf } from './list.ts';
import type { Stamp } from './plain.ts';
import { saidOnce } from './scan.ts';

/**
 * Reads a small JSON file, waiting for one another program holds for a moment: undefined when there is none, the store's
 * `Fail` when it cannot be read or is not what it should be. A field said twice is damage: which of the two would count?
 */
export const readKept = async <T>(path: string, codec: Codec<T>): Promise<T | undefined> => {
  try {
    const bytes = await retryBusy(() => readFile(path));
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
  /** Whether a change may go over a file that cannot be read. By default it is refused: what the file held may matter. */
  overDamage?: boolean;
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

  const look = async (again = false): Promise<void> => {
    const at = await stampOf(path);
    if (read && !again && error === undefined && at === stamp) return;
    try {
      value = (await o.read()) ?? o.none();
      error = undefined;
    } catch (e) {
      error = e;
      value = (o.unreadable ?? o.none)(e);
    }
    [stamp, read] = [at, true];
    o.took?.(value);
  };
  const put = async (next: T): Promise<void> => {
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
    now: () => value,
    checked: () =>
      locks.run(key, async () => {
        await look();
        return current();
      }),
    change: (change) =>
      locks.run(key, async () => {
        await o.before?.();
        await look();
        if (error !== undefined && !o.overDamage) throw error;
        const next = await change(value);
        if (next !== value) await put(next);
        return value;
      }),
    inside: { look, put, value: current },
  };
};

/** A file with a record for each project, read when asked: only the project at work needs its own. */
export interface ByProject<T> extends KeptByProject<T> {
  /** As `read`, where a file that cannot be read is an error and not an empty record. */
  checked(project: string): Promise<T>;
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
