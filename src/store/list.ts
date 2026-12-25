// The sidebar's rows, kept by each file's length and time so a list reads only the files that changed. Reading one decodes a
// whole conversation to take a few fields: hundreds of megabytes, twice a turn. Every save writes a new file and renames it
// into place, so a changed file has a new time.
//
// The rows are also kept on the disk (`conversation-list.json`), so a start lists from one small file.
import { constants, statSync } from 'node:fs';
import { copyFile, lstat, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { Clock } from '../lib/clock.ts';
import { missing, readJson, retryBusy, temporaryBeside, writeFault } from '../lib/files.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { encode } from '../shared/codec/json.ts';
import { listFile } from '../shared/codec/store.ts';
import type { Summary } from '../shared/model.ts';
import type { ListRow } from '../shared/store.ts';
import { fault, plainId } from './fault.ts';
import { type Stamp, stampFrom } from './plain.ts';
import { type Indexed, ROW_VERSION } from './row.ts';

/** Outside an upgrade, a busy list writes this often at most. Closing writes it too. */
const KEEP_EVERY_MS = 30_000;
const RECHECK_MS = 60_000;
const STREAM_PAUSE_MS = 100;
const DAY_MS = 86_400_000;

export const stampOf = async (path: string): Promise<Stamp | undefined> => {
  try {
    return stampFrom(await stat(path, { bigint: true }));
  } catch {
    return undefined;
  }
};
const lengthOf = (stamp: Stamp): number => Number(stamp.slice(0, stamp.indexOf(':')));
const timeOf = (stamp: Stamp): bigint => BigInt(stamp.slice(stamp.indexOf(':') + 1));

export interface Row extends Indexed {
  readonly stamp: Stamp;
}

/** The legacy package identity, kept for the compatibility test. */
export const buildOf = (file: string): string => {
  const own = process as { noAsar?: boolean };
  const before = own.noAsar;
  own.noAsar = true;
  try {
    const { size, mtimeNs } = statSync(/^.*?\.asar(?=[/\\])/.exec(file)?.[0] ?? file, { bigint: true });
    return `node-${size}-${mtimeNs}`;
  } catch {
    return '';
  } finally {
    own.noAsar = before;
  }
};

export interface Recheck {
  signal: AbortSignal;
  streaming(): boolean;
  changed(id: string): void;
  checked(id: string, row: Summary | null): Promise<void>;
}

export interface Rows {
  /** The rows of every conversation, the newest first, after a look at every file: only those that changed are read. */
  list(preview?: boolean): Promise<Summary[]>;
  /** The same from memory alone: what the last look and the saves since then know. */
  now(preview?: boolean): Summary[];
  pending(id?: string): boolean;
  recheck(options: Recheck): Promise<void>;
  /** Whether a file is known under `id`, readable or not. */
  has(id: string): boolean;
  /** The row of `id` if its file is still the one it was made from. */
  current(id: string): Promise<Row | undefined>;
  /** The row as last known, whatever happened to the file since. */
  known(id: string): Row | undefined;
  set(id: string, row: Row): void;
  /** Whether a file could not be read, only once so far. */
  unsure(): boolean;
  /** The file is gone. */
  forget(id: string): void;
  /** The file was read or written well: failures before that no longer count. */
  readable(id: string): void;
  /** Reads the kept rows, once. */
  ready(): Promise<void>;
  /** Writes the kept rows when they changed, at most every half a minute unless `now`. */
  keep(now: boolean): Promise<void>;
  /** The ids that have a file. */
  ids(): Promise<string[]>;
  damaged(id: string): Promise<string>;
  removeDamaged(id: string): Promise<void>;
}

export interface RowsOptions {
  directory: string;
  /** Where the rows are kept between runs. */
  file: string;
  clock: Clock;
  /** Tests can stand in for other row rules. */
  build?: string;
  read(id: string): Promise<Indexed | undefined>;
}

export const rowsOf = ({ directory, file, clock, build = `rows-${ROW_VERSION}`, read }: RowsOptions): Rows => {
  const rows = new Map<string, Row>();
  const pending = new Set<string>();
  /** The files whose last reading failed, and whether the person dismissed that exact file for this run. */
  const unreadable = new Map<string, { stamp: Stamp; dismissed: boolean; row?: Summary }>();
  const path = (id: string): string => join(directory, `${id}.json`);
  let loaded: Promise<void> | undefined;
  let dirty = false;
  let keptAt = -Infinity;
  const locks = keyedMutex();
  /** One at a time: two lists would read the same files. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => locks.run('list', work);
  /** A whole conversation in memory at a time, whatever the length of the list. */
  const alone = <T>(work: () => Promise<T>): Promise<T> => locks.run('read', work);

  const set = (id: string, row: Row): void => {
    pending.delete(id);
    rows.set(id, row);
    dirty = true;
  };
  const forget = (id: string): void => {
    pending.delete(id);
    dirty = rows.delete(id) || dirty;
    unreadable.delete(id);
  };
  const known = (id: string): Row | undefined => pending.has(id) ? undefined : rows.get(id);
  const load = async (): Promise<void> => {
    const kept = await readJson(file, listFile).catch(() => undefined);
    if (!kept || build === '') return;
    for (const { file: name, len, modified, temporary, index, pending: unfinished } of kept.rows) {
      const id = name.endsWith('.json') ? name.slice(0, -5) : '';
      // Only a plain name inside the folder, and a time a file can have; one already known here is newer.
      if (!plainId(id) || index.row.id !== id || !modified || modified[1] >= 1e9 || rows.has(id)) continue;
      if (kept.build !== build || unfinished) pending.add(id);
      rows.set(id, { stamp: `${len}:${BigInt(modified[0]) * 1_000_000_000n + BigInt(modified[1])}`, temporary, index });
    }
  };
  const ready = (): Promise<void> => (loaded ??= load());

  const write = async (): Promise<void> => {
    dirty = false;
    keptAt = clock.steady();
    const kept: ListRow[] = [...rows].map(([id, { stamp, temporary, index }]) => {
      const at = timeOf(stamp);
      return { file: `${id}.json`, ...(pending.has(id) && { pending: true }), len: lengthOf(stamp), modified: [Number(at / 1_000_000_000n), Number(at % 1_000_000_000n)], temporary, index };
    });
    // Only a help for the next start: a write that fails leaves that start to read the files.
    const temporary = temporaryBeside(file);
    try {
      await writeFile(temporary, encode(listFile, { build, rows: kept }));
      await rename(temporary, file);
    } catch {
      dirty = true;
      await rm(temporary, { force: true }).catch(() => {});
    }
  };

  const ids = async (): Promise<string[]> => (await readdir(directory)).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
  let missed = false;
  const now = (preview = false): Summary[] => {
    const seen = [...rows].map(([id, row]) => ((preview && !missed) || !pending.has(id) ? shown(row) : undefined));
    for (const [id, u] of unreadable) if (!rows.has(id)) seen.push(u.row);
    return seen.filter((row) => row !== undefined).sort((a, b) => b.updatedAt - a.updatedAt);
  };

  /** What stands in the list for a file that failed twice: the person sees there is something, and its bytes are kept. */
  const damagedRow = async (id: string, stamp: Stamp): Promise<Summary | undefined> => {
    const before = unreadable.get(id);
    unreadable.set(id, { stamp, dismissed: false });
    // Once may be a scanner holding it or a copy half done: it is tried again at the next list.
    if (!before) return undefined;
    if (before.dismissed && before.stamp === stamp) {
      unreadable.set(id, before);
      return undefined;
    }
    if (!plainId(id)) return undefined;
    await preserve(path(id), `${path(id)}.damaged`);
    const row: Summary = { id, title: id, reason: 'reason.conversation_damaged', area: 'chat', updatedAt: Number(timeOf(stamp) / 1_000_000n) };
    if (unreadable.has(id)) unreadable.set(id, { stamp, dismissed: false, row });
    return row;
  };
  const fresh = async (id: string, preview: boolean): Promise<Summary | undefined> => {
    const stamp = await stampOf(path(id));
    if (rows.has(id) && ((!preview && pending.has(id)) || rows.get(id)?.stamp !== stamp)) forget(id);
    if (stamp === undefined) return undefined;
    const before = rows.get(id);
    if (before?.stamp === stamp) {
      unreadable.delete(id);
      return shown(before);
    }
    const indexed = await alone(() => read(id));
    // A save may have made a newer row meanwhile.
    const newer = rows.get(id);
    if (newer !== before) return newer && shown(newer);
    if (!indexed) return damagedRow(id, stamp);
    const row: Row = { stamp, ...indexed };
    unreadable.delete(id);
    set(id, row);
    return shown(row);
  };
  /** The row a person sees: a temporary conversation has none, and a done card nobody opens goes by itself. */
  const shown = ({ temporary, index }: Row): Summary | undefined => {
    if (temporary) return undefined;
    const { ended, ...row } = index.row;
    const days = ended?.kind === 'failed' ? 1 : 7;
    return ended && clock.now() - ended.at < days * DAY_MS ? { ...row, ended } : row;
  };
  const listed = async (preview: boolean): Promise<Summary[]> => {
    await ready();
    const all = await ids().catch(() => undefined);
    missed = !all;
    if (!all) return now();
    const there = new Set(all);
    for (const id of rows.keys()) if (!there.has(id)) forget(id);
    for (const id of unreadable.keys()) if (!there.has(id)) unreadable.delete(id);
    const answer: Summary[] = [];
    // Most cost one look at the file.
    for (let from = 0; from < all.length; from += 16) {
      for (const row of await Promise.all(all.slice(from, from + 16).map((id) => fresh(id, preview)))) if (row) answer.push(row);
    }
    return answer.sort((a, b) => b.updatedAt - a.updatedAt);
  };

  const check = async (id: string, before: Row, signal: AbortSignal): Promise<void> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const stamp = await stampOf(path(id));
      if (signal.aborted || rows.get(id) !== before) return;
      const indexed = stamp && (await alone(() => read(id)));
      const after = await stampOf(path(id));
      // A save, opening or removal during the worker's read wins, even if the file kept its timestamp.
      if (signal.aborted || rows.get(id) !== before) return;
      if (stamp && stamp === after && indexed) {
        set(id, { stamp, ...indexed });
        return;
      }
      if (!attempt) {
        await pause(300);
        continue;
      }
      forget(id);
      if (stamp && stamp === after && !indexed) {
        unreadable.set(id, { stamp, dismissed: false });
        await damagedRow(id, stamp);
      }
    }
  };
  const recheck: Rows['recheck'] = async ({ signal, streaming, changed, checked }) => {
    const todo = [...pending].map((id) => [id, rows.get(id)!] as const);
    for (const [id, before] of todo) {
      if (signal.aborted) return;
      await pause(streaming() ? STREAM_PAUSE_MS : 0);
      if (signal.aborted) return;
      const limit = new AbortController();
      const stop = AbortSignal.any([signal, limit.signal]);
      const one = async (): Promise<void> => {
        await check(id, before, stop);
        if (stop.aborted) return;
        const row = known(id);
        if (!isDeepStrictEqual(shown(before), row ? shown(row) : unreadable.get(id)?.row)) changed(id);
        await inTurn(async () => {
          if (dirty && !signal.aborted) await write();
        });
        const current = known(id);
        if (current && !stop.aborted) await checked(id, current.temporary ? null : current.index.row);
      };
      const late = Promise.withResolvers<void>();
      const timer = setTimeout(() => {
        limit.abort();
        late.reject(new Error('conversation row check timed out'));
      }, RECHECK_MS);
      timer.unref();
      try {
        await Promise.race([one(), late.promise]);
      } finally {
        clearTimeout(timer);
      }
    }
  };

  return {
    now,
    pending: (id) => id === undefined ? pending.size > 0 : pending.has(id),
    recheck,
    has: (id) => rows.has(id) || unreadable.has(id),
    unsure: () => missed || [...unreadable.values()].some((u) => !u.row && !u.dismissed),
    forget,
    list: (preview = false) =>
      inTurn(async () => {
        const answer = await listed(preview);
        if (dirty && build !== '' && clock.steady() - keptAt >= KEEP_EVERY_MS) await write();
        return answer;
      }),
    async current(id) {
      const row = known(id);
      return row && (await stampOf(path(id))) === row.stamp ? row : undefined;
    },
    known,
    set,
    readable: (id) => void unreadable.delete(id),
    ready,
    keep: (now) =>
      inTurn(async () => {
        if (loaded && dirty && build !== '' && (now || clock.steady() - keptAt >= KEEP_EVERY_MS)) await write();
      }),
    ids: () => ids().catch(() => []),
    async damaged(id) {
      if (!plainId(id)) throw fault('read');
      const copy = `${path(id)}.damaged`;
      if (!(await lstat(copy).then((s) => s.isFile(), () => false))) throw fault('read');
      return copy;
    },
    async removeDamaged(id) {
      if (!plainId(id)) throw fault('write');
      try {
        await retryBusy(() => rm(`${path(id)}.damaged`));
      } catch (e) {
        if (!missing(e)) throw writeFault(e);
      }
      const stamp = await stampOf(path(id));
      if (stamp !== undefined) unreadable.set(id, { stamp, dismissed: true });
    },
  };
};

/** Copies a damaged file's bytes, once: later failures never write over the first ones kept. */
const preserve = async (from: string, to: string): Promise<void> => {
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL);
  } catch {
    // It is there already, or cannot be made; the damaged file itself stays where it is either way.
    return;
  }
  const copy = await open(to, 'r+').catch(() => undefined);
  await copy?.sync().catch(() => {});
  await copy?.close();
};
