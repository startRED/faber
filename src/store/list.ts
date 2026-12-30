// The sidebar's rows, kept by each file's length and time so a list reads only the files that changed. Reading one decodes a
// whole conversation to take a few fields: hundreds of megabytes, twice a turn. Every save writes a new file and renames it
// into place, so a changed file has a new time.
//
// The rows are also kept on the disk (`conversation-list.json`), so a start lists from one small file.
import { constants, statSync } from 'node:fs';
import { copyFile, lstat, open, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Clock } from '../lib/clock.ts';
import { missing, readJson, retryBusy, temporaryBeside, writeFault } from '../lib/files.ts';
import { keyedMutex } from '../lib/mutex.ts';
import { encode } from '../shared/codec/json.ts';
import { listFile } from '../shared/codec/store.ts';
import type { Summary } from '../shared/model.ts';
import type { ListRow } from '../shared/store.ts';
import { fault, isFault, plainId } from './fault.ts';
import { type Stamp, stampFrom } from './plain.ts';
import { type Indexed, ROW_VERSION } from './row.ts';

const KEEP_EVERY_MS = 30_000;
// Parsing 200 MB at 30 MB/s takes about seven seconds. Leave room for slow disk reads too.
const ROW_MS = 20_000;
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

export interface Rows {
  /** The rows of every conversation, the newest first, after a look at every file: only those that changed are read. */
  list(secondLook?: boolean): Promise<Summary[]>;
  /** The same from memory alone: what the last look and the saves since then know. */
  now(): Summary[];
  /** Whether a file is known under `id`, readable or not. */
  has(id: string): boolean;
  /** The row of `id` if its file is still the one it was made from. */
  current(id: string): Promise<Row | undefined>;
  /** The row as last known, whatever happened to the file since. */
  known(id: string): Row | undefined;
  set(id: string, row: Row): void;
  /** Makes the row again from its file, for one an older Faber wrote without a field. */
  again(id: string): Promise<Row | undefined>;
  /** Whether a scan or read needs another look. */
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
  read(id: string, signal: AbortSignal): Promise<Indexed | undefined>;
}

export const rowsOf = ({ directory, file, clock, build = `rows-${ROW_VERSION}`, read }: RowsOptions): Rows => {
  const rows = new Map<string, Row>();
  /** The files whose last reading failed, and whether the person dismissed that exact file for this run. */
  const unreadable = new Map<string, { stamp?: Stamp; dismissed: boolean; timedOut?: boolean; row?: Summary }>();
  const path = (id: string): string => join(directory, `${id}.json`);
  let loaded: Promise<void> | undefined;
  let dirty = false;
  let keptAt = -Infinity;
  const locks = keyedMutex();
  /** One at a time: two lists would read the same files. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => locks.run('list', work);

  const set = (id: string, row: Row): void => {
    unreadable.delete(id);
    rows.set(id, row);
    dirty = true;
  };
  const forget = (id: string): void => {
    dirty = rows.delete(id) || dirty;
    unreadable.delete(id);
  };
  const load = async (): Promise<void> => {
    const kept = await readJson(file, listFile).catch(() => undefined);
    if (!kept || build === '' || kept.build !== build) return;
    for (const { file: name, len, modified, temporary, index } of kept.rows) {
      const id = name.endsWith('.json') ? name.slice(0, -5) : '';
      // Only a plain name inside the folder, and a time a file can have; one already known here is newer.
      if (!plainId(id) || index.row.id !== id || !modified || modified[1] >= 1e9 || rows.has(id)) continue;
      rows.set(id, { stamp: `${len}:${BigInt(modified[0]) * 1_000_000_000n + BigInt(modified[1])}`, temporary, index });
    }
  };
  const ready = (): Promise<void> => (loaded ??= load());

  const write = async (): Promise<void> => {
    dirty = false;
    keptAt = clock.steady();
    const kept: ListRow[] = [...rows].map(([id, { stamp, temporary, index }]) => {
      const at = timeOf(stamp);
      return { file: `${id}.json`, len: lengthOf(stamp), modified: [Number(at / 1_000_000_000n), Number(at % 1_000_000_000n)], temporary, index };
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
  const unsure = (): boolean => missed || [...unreadable.values()].some((u) => u.timedOut || (!u.row && !u.dismissed));
  const now = (): Summary[] => {
    const seen = [...rows.values()].map(shown);
    for (const [id, u] of unreadable) if (!rows.has(id)) seen.push(u.row);
    return seen.filter((row) => row !== undefined).sort((a, b) => b.updatedAt - a.updatedAt);
  };

  /** What stands in the list for a file that failed twice: the person sees there is something, and its bytes are kept. */
  const damagedRow = async (id: string, stamp: Stamp): Promise<void> => {
    const before = unreadable.get(id);
    if (before?.dismissed && before.stamp === stamp) return;
    unreadable.set(id, { stamp, dismissed: false });
    if (before?.stamp === undefined || !plainId(id)) return;
    await preserve(path(id), `${path(id)}.damaged`);
    const row: Summary = { id, title: id, reason: 'reason.conversation_damaged', area: 'chat', updatedAt: Number(timeOf(stamp) / 1_000_000n) };
    if (unreadable.has(id)) unreadable.set(id, { stamp, dismissed: false, row });
  };
  const fresh = async (id: string, stamp: Stamp): Promise<void> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (rows.has(id)) return;
      const stop = new AbortController();
      const late = Promise.withResolvers<never>();
      const cancel = clock.after(ROW_MS, () => {
        stop.abort();
        late.reject(fault('read'));
      });
      let indexed: Indexed | null | undefined;
      try {
        indexed = await Promise.race([read(id, stop.signal), late.promise]);
      } catch (e) {
        if (isFault(e, 'corrupt')) indexed = null;
      } finally {
        cancel();
      }
      if (stop.signal.aborted) {
        if (rows.has(id)) return;
        const row: Summary = { id, title: id, reason: 'reason.conversation_unreadable', area: 'chat', updatedAt: Number(timeOf(stamp) / 1_000_000n) };
        unreadable.set(id, { dismissed: false, timedOut: true, ...(plainId(id) && { row }) });
        return;
      }
      const after = await stampOf(path(id));
      // A save or an opening during the read wins, even with the same timestamp.
      if (rows.has(id)) return;
      if (after === undefined) {
        missed = true;
        return;
      }
      if (after !== stamp) {
        stamp = after;
        continue;
      }
      if (indexed === undefined) break;
      if (indexed === null) await damagedRow(id, stamp);
      else set(id, { stamp, ...indexed });
      return;
    }
    unreadable.set(id, { dismissed: false });
  };
  /** The row a person sees: a temporary conversation has none, and a done card nobody opens goes by itself. */
  const shown = ({ temporary, index }: Row): Summary | undefined => {
    if (temporary) return undefined;
    const { ended, ...row } = index.row;
    const days = ended?.kind === 'failed' ? 1 : 7;
    return ended && clock.now() - ended.at < days * DAY_MS ? { ...row, ended } : row;
  };
  const listed = async (secondLook: boolean): Promise<Summary[]> => {
    await ready();
    const all = await ids().catch(() => undefined);
    missed = !all;
    if (!all) return now();
    const there = new Set(all);
    for (const id of rows.keys()) if (!there.has(id)) forget(id);
    for (const id of unreadable.keys()) if (!there.has(id)) unreadable.delete(id);
    const todo: { id: string; stamp: Stamp }[] = [];
    for (let from = 0; from < all.length; from += 16) {
      await Promise.all(all.slice(from, from + 16).map(async (id) => {
        if (secondLook && unreadable.get(id)?.timedOut) return;
        const before = rows.get(id);
        const stamp = await stampOf(path(id));
        if (rows.get(id) !== before) return;
        if (stamp === undefined) {
          missed = true;
          return;
        }
        if (before?.stamp === stamp) return;
        if (before) forget(id);
        todo.push({ id, stamp });
      }));
    }
    todo.sort((a, b) => lengthOf(b.stamp) - lengthOf(a.stamp));
    let next = 0;
    const readNext = async (): Promise<void> => {
      while (next < todo.length) {
        const { id, stamp } = todo[next++]!;
        try {
          await fresh(id, stamp);
        } catch {
          missed = true;
        }
      }
    };
    // Each reader holds an entire conversation, including parts the main file's size cannot predict.
    await Promise.all([readNext(), readNext()]);
    return now();
  };

  return {
    now,
    has: (id) => rows.has(id) || unreadable.has(id),
    unsure,
    forget,
    list: (secondLook = false) =>
      inTurn(async () => {
        const answer = await listed(secondLook);
        if (dirty && !unsure() && build !== '' && clock.steady() - keptAt >= KEEP_EVERY_MS) await write();
        return answer;
      }),
    async current(id) {
      const row = rows.get(id);
      return row && (await stampOf(path(id))) === row.stamp ? row : undefined;
    },
    known: (id) => rows.get(id),
    set,
    async again(id) {
      const stamp = await stampOf(path(id));
      const indexed = stamp === undefined ? undefined : await read(id, new AbortController().signal);
      // A save meanwhile made a newer one.
      if (indexed && stamp !== undefined && (await stampOf(path(id))) === stamp) set(id, { stamp, ...indexed });
      return rows.get(id);
    },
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
