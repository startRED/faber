// What Faber brings for the models of this PC, each only when the person asks: a model from its page, or the engine from
// llama.cpp's releases. One at a time and in order. What came stays on the disk, so a pause, a lost connection or a restart goes
// on from there, and nothing takes its real name until every byte is the one its source announced.
// Cost: one download and a megabyte while something is coming; nothing otherwise.
import { existsSync, rmdirSync, statSync } from 'node:fs';
import { link, mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Services } from '../../contract/ports.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import type { DownloadAction, DownloadState, LocalDownload } from '../../shared/engine.ts';
import { Fail } from '../../shared/failure.ts';
import type { LocalModel, LocalOffer, RemoteFile, SavedDownload } from '../../shared/store.ts';
import { continueDownload, defaultFetch, digestOf, extractZip, fetchHead, isWriteFailure, type Reach } from '../../store/install.ts';
import { of as headerOf } from '../../store/local_models/gguf.ts';
import { type Network, repository, search, type Version, versions } from '../../store/local_models/hub.ts';
import { engineFiles, installEngine, ownEngine } from '../../store/local_models/pc.ts';
import { arrived, isEngine, partOf, placeOf, sizeOf } from '../../store/local_models.ts';
import { modelFiles } from './found.ts';
import { joined, type LocalList, type PcParts, real, valid } from './list.ts';

const TELL_EVERY_MS = 500;
/** What stays free on the disk: the system and the person's own work need it. */
const SPARE = 1024 * 1024 * 1024;
/** How long a close waits for an engine that is taking its place. */
const CLOSE_MS = 5_000;
const DISK = 'error.localModel.disk';

export interface FetchParts extends PcParts {
  readonly reach: Omit<Reach, 'signal'>;
  /** Tries in a row that bring nothing new before the download waits for the person. */
  readonly tries: number;
  readonly wait: (ms: number, stop?: AbortSignal) => Promise<unknown>;
  /** Bytes free on the drive of a folder; null when it cannot be known. */
  readonly free: (folder: string) => Promise<number | null>;
}

const samePlaces = (a: SavedDownload, b: SavedDownload): boolean =>
  a.folder === b.folder && a.files.length === b.files.length && a.files.every((file, i) => file.path === b.files[i]?.path);
/** The same files in the same place, whatever version of the page they were read from. */
const sameFiles = (a: SavedDownload, b: SavedDownload): boolean =>
  samePlaces(a, b) && a.files.every((file, i) => file.size === b.files[i]?.size && file.sha256 === b.files[i]?.sha256);
const codeOf = (e: unknown): string => (e as { code?: string } | null)?.code ?? 'unknown';
const lengthOf = (file: string): number => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

/** Deletes what came of a download that was given up, and the folders it leaves empty. Whole files are the person's own. */
const clear = async (download: SavedDownload): Promise<void> => {
  // Takes only an empty one.
  const emptied = (folder: string): boolean => {
    try {
      rmdirSync(folder);
      return true;
    } catch {
      return false;
    }
  };
  const inside = (folder: string): boolean => {
    const from = path.relative(download.folder, folder);
    return from === '' || (!from.startsWith('..') && !path.isAbsolute(from));
  };
  for (const file of download.files) {
    const part = partOf(download, file);
    if (part === null) continue;
    await rm(part, { force: true }).catch(() => {});
    for (let folder = path.dirname(part); inside(folder) && emptied(folder); folder = path.dirname(folder));
  }
  emptied(path.dirname(download.folder));
};

interface Running {
  shown: LocalDownload;
  readonly stop: AbortController;
}
/** Says how far a download is. */
type Tell = (done: number, state: DownloadState) => void;

export type LocalFetches = ReturnType<typeof localFetches>;
export const localFetches = (s: Services, parts: FetchParts, list: LocalList) => {
  /** The ones to bring, in order. After a restart all of them wait for the person. */
  let wanted: string[] = [];
  let running: Running | undefined;
  /** The last task. The next one waits for it to be over: two never write to one file. */
  let task: Promise<void> = Promise.resolve();
  let closed = false;
  const failed = new Map<string, string>();
  /** The engine the person had chosen when they asked for Faber's, which takes its place. One chosen later stays. */
  let replaces: string | undefined;
  /** One change of the line at a time. Nothing here waits for a download while it holds it. */
  const locks = keyedMutex();
  const alone = <T>(work: () => Promise<T>): Promise<T> => locks.run('line', work);

  const tell = (download: LocalDownload): void => s.tell({ type: 'localDownload', download });
  const saved = (): readonly SavedDownload[] => list.now().downloads ?? [];
  const status = (download: SavedDownload): LocalDownload => {
    if (running?.shown.id === download.id) return running.shown;
    const { id, name, engine } = download;
    const error = failed.get(id);
    return { id, name, engine, state: wanted.includes(id) ? 'waiting' : 'paused', size: sizeOf(download), done: arrived(download), speed: 0, ...(error !== undefined && { error }) };
  };
  const installing = (id: string): boolean => running?.shown.id === id && running.shown.state === 'installing';
  /** Ends the one running, when it is `id`. */
  const halt = (id: string): void => {
    if (running?.shown.id !== id) return;
    running.stop.abort();
    running = undefined;
  };

  // ---- One download ----

  /** Told to the screen at most twice a second. */
  const teller = (mine: Running): Tell => {
    let [at, had] = [s.clock.steady(), 0];
    let last: DownloadState | undefined;
    return (done, state) => {
      const now = s.clock.steady();
      if (running !== mine || (last === state && now - at < TELL_EVERY_MS)) return;
      const speed = Math.floor(Math.max(done - had, 0) / Math.max((now - at) / 1000, 0.001));
      const { shown } = mine;
      // Half of the last reading and half of this one: a number that jumps cannot be read.
      const smooth = last !== state || state !== 'running' ? 0 : shown.speed > 0 ? Math.floor((shown.speed + speed) / 2) : speed;
      [at, had, last] = [now, done, state];
      mine.shown = { ...shown, done, state, speed: smooth };
      tell(mine.shown);
    };
  };

  interface Place {
    readonly file: RemoteFile;
    readonly url: string;
    readonly place: string;
    readonly part: string;
  }
  // Another version given up meanwhile takes the folders it leaves empty, and this one may not have written to them yet.
  const room = (part: string): Promise<unknown> => mkdir(path.dirname(part), { recursive: true }).catch(() => Promise.reject(new Fail(DISK)));
  const placesOf = async (download: SavedDownload): Promise<Place[]> => {
    const places: Place[] = [];
    for (const file of download.files) {
      const [place, part] = [placeOf(download, file), partOf(download, file)];
      if (place === null || part === null) throw new Fail('error.localModel.digest');
      await room(part);
      // A source replaced in tests keeps the path of the real one.
      const { loopback } = parts.reach;
      places.push({ file, place, part, url: loopback ? `${loopback}${new URL(file.url).pathname}` : file.url });
    }
    return places;
  };
  /** The person's own files are read here, never written. */
  const same = async (at: string, file: RemoteFile, stop: AbortSignal): Promise<boolean> =>
    lengthOf(at) === file.size && (await digestOf(at, stop).catch(() => '')) === file.sha256;

  /** Uses what is on this disk already, since versions of one model often share a part of many gigabytes, and answers the bytes
   * that are left to bring. */
  const reuse = async (download: SavedDownload, places: readonly Place[], roots: readonly string[], stop: AbortSignal): Promise<number> => {
    let left = 0;
    for (const { file, place, part } of places) {
      if (existsSync(place)) {
        if (await same(place, file, stop)) continue;
        stop.throwIfAborted();
        throw new Fail('error.localModel.exists');
      }
      if (!download.engine && !existsSync(part)) {
        for (const twin of modelFiles(roots).filter((at) => lengthOf(at) === file.size).slice(0, 3)) {
          if (!(await same(twin, file, stop))) continue;
          await room(part);
          if (await link(real(twin), part).then(() => true, () => false)) break;
        }
      }
      left += file.size - Math.min(lengthOf(part), file.size);
    }
    stop.throwIfAborted();
    return left;
  };

  const bringOne = async ({ file, url, place, part }: Place, before: number, say: Tell, stop: AbortSignal): Promise<void> => {
    let tries = 0;
    while (!existsSync(place)) {
      await room(part);
      const had = lengthOf(part);
      const heard = (have: number, growing: boolean): void => say(before + (growing ? have : had), growing ? 'running' : 'checking');
      try {
        const sum = await continueDownload(url, part, file.size, { ...parts.reach, signal: stop }, heard);
        if (sum === file.sha256) return;
        await rm(part, { force: true }).catch(() => {});
        throw new Fail('error.localModel.digest');
      } catch (e) {
        stop.throwIfAborted();
        if (e instanceof Fail) throw e;
        s.log(`a download for the models on this PC stopped: ${(e as { fault?: string }).fault ?? 'unknown'}`);
        if (isWriteFailure(e)) throw new Fail(DISK);
        tries = lengthOf(part) > had ? 1 : tries + 1;
        if (tries >= parts.tries) throw new Fail('error.localModel.network');
        await parts.wait(1000 * 2 ** tries, stop);
      }
    }
  };

  /** The files take their names; a model is read and answered. This part is not stopped halfway. */
  const settle = async (download: SavedDownload, places: readonly Place[]): Promise<LocalModel | null> => {
    if (download.engine) {
      const archives = places.map(({ place, part }) => (existsSync(part) ? part : place));
      await installEngine(archives, download.folder, { extract: extractZip, wait: async (ms) => void (await parts.wait(ms)), log: () => s.log('the engine of the local models did not unpack') });
      return null;
    }
    for (const { place, part } of places) if (!existsSync(place)) await rename(part, place).catch(() => Promise.reject(new Fail(DISK)));
    // The first part is the one the engine opens.
    const first = places[0]?.place;
    if (first === undefined) throw new Fail(DISK);
    let header;
    try {
      header = headerOf(first);
    } catch {
      throw new Fail('error.localModel.file');
    }
    return valid((await list.made(first, header)).model);
  };

  /** Brings every file, checks each against its source's own digest, and only then gives them their names. */
  const bring = async (download: SavedDownload, roots: readonly string[], say: Tell, stop: AbortSignal): Promise<LocalModel | null> => {
    const places = await placesOf(download);
    const left = await reuse(download, places, roots, stop);
    // The engine is unpacked beside its archives and takes about twice their size.
    const needed = left + SPARE + (download.engine ? sizeOf(download) * 2 : 0);
    const free = left > 0 ? await parts.free(download.folder) : null;
    if (free !== null && free < needed) throw new Fail('error.localModel.space');
    let before = 0;
    for (const place of places) {
      await bringOne(place, before, say, stop);
      before += place.file.size;
    }
    stop.throwIfAborted();
    say(before, 'installing');
    return settle(download, places);
  };

  // ---- The line ----

  /** A download ended: with its model, with the engine (null), or with the reason it stopped. */
  const ended = async (mine: Running, download: SavedDownload, result: { readonly model: LocalModel | null } | { readonly error: string }): Promise<void> => {
    // Paused or given up while it ended.
    if (running !== mine) return;
    let done = false;
    if ('error' in result) failed.set(download.id, result.error);
    else {
      done = await list
        .change(({ engine, ...rest }) => {
          const kept = engine !== undefined && !(download.engine && (engine === replaces || !isEngine(engine)));
          const now = { ...rest, ...(kept && { engine }), downloads: (rest.downloads ?? []).filter((d) => d.id !== download.id) };
          // On a full list the file still waits on the page, under the ones found here.
          return result.model ? joined(now, result.model) : now;
        })
        .then(() => true, () => false);
    }
    wanted = wanted.filter((id) => id !== download.id);
    running = undefined;
    const shown = status(download);
    // The engine's archives are gone by now.
    tell(done ? { ...shown, state: 'done', done: shown.size } : { ...shown, state: 'paused' });
    next();
  };
  const next = (): void => {
    if (running || closed) return;
    const all = saved();
    const download = wanted.map((id) => all.find((d) => d.id === id)).find((d) => d !== undefined);
    if (!download) return;
    const mine: Running = { shown: { ...status(download), state: 'checking' }, stop: new AbortController() };
    running = mine;
    tell(mine.shown);
    const roots = [...list.roots(), ...list.now().models.map((m) => path.dirname(m.file))];
    const before = task;
    const { signal } = mine.stop;
    // Stopped, this task still waits for the one before it: the one after it would otherwise not.
    task = before.then(async () => {
      if (signal.aborted) return;
      const result = await bring(download, roots, teller(mine), signal).then(
        (model) => ({ model }),
        (e: unknown) => {
          if (signal.aborted) return null;
          if (!(e instanceof Fail)) s.log(`a download for the models on this PC broke: ${codeOf(e)}`);
          return { error: e instanceof Fail ? e.key : DISK };
        },
      );
      if (result) await alone(() => ended(mine, download, result));
    }).catch((e: unknown) => s.log(`the end of a download for the models on this PC was lost: ${codeOf(e)}`));
  };
  /** Takes a download off the list with what came of it. */
  const giveUp = async (download: SavedDownload): Promise<void> => {
    await list.change((now) => ({ ...now, downloads: (now.downloads ?? []).filter((d) => d.id !== download.id) }));
    wanted = wanted.filter((id) => id !== download.id);
    halt(download.id);
    tell({ ...status(download), state: 'gone' });
    // While another one is coming, nothing writes to the files of this one any more. Otherwise its own task may still be ending,
    // and whatever comes next waits for both.
    if (running) void clear(download);
    else task = task.then(() => clear(download));
  };
  /** Puts a download in line, or goes on with the same one when it was left halfway. */
  const add = (asked: SavedDownload): Promise<void> =>
    alone(async () => {
      const there = saved().find((d) => samePlaces(d, asked));
      let download = asked;
      if (there && sameFiles(there, asked)) {
        // The address names a version of the page, and the site may have dropped the old one.
        download = { ...asked, id: there.id };
        await list.change((now) => ({ ...now, downloads: (now.downloads ?? []).map((d) => (d.id === there.id ? download : d)) }));
      } else {
        const first = asked.files[0] && placeOf(asked, asked.files[0]);
        if ((!asked.engine && list.now().models.some((m) => m.file === first)) || (there && installing(there.id))) throw new Fail('error.localModel.already');
        // The site changed the files since: what came of the old ones is of no use.
        if (there) await giveUp(there);
        await list.change((now) => ({ ...now, downloads: [...(now.downloads ?? []), asked] }));
      }
      failed.delete(download.id);
      if (!wanted.includes(download.id)) wanted.push(download.id);
      tell(status(download));
      next();
    });

  // ---- What the person asks ----

  const network: Network = {
    get: (url) => defaultFetch(url, parts.reach),
    head: (url, length) => fetchHead(url, length, parts.reach),
    log: () => s.log('the site of the models did not answer'),
    ...(parts.reach.loopback ? { site: parts.reach.loopback } : {}),
  };
  const versionsOf = async (repo: string): Promise<Version[]> => versions(repo, await parts.pc(), network);
  const engine = async (): Promise<void> => {
    const ours = engineFiles(s.dataDir, await parts.pc());
    if (!ours) throw new Fail('error.localModel.engineHere');
    replaces = list.now().engine;
    await add({ id: s.newId(), name: 'llama.cpp', engine: true, folder: ours.folder, files: ours.files });
  };
  return {
    status, add, engine,
    all: () => saved().map(status),
    working: () => running !== undefined,
    /** The models on the site that answer to `words`. */
    search: (words: string): Promise<LocalOffer[]> => search(words, network),
    versions: versionsOf,
    /** Brings one version of a model, and the engine before it on a PC that has none. */
    async model(typed: string, name: string): Promise<void> {
      const repo = repository(typed);
      if (repo === undefined) throw new Fail('error.localModel.search');
      const version = (await versionsOf(repo)).find((v) => v.name === name);
      if (!version) throw new Fail('error.localModel.noVersions');
      // The engine the person chose may have left: the one Faber brought is still no reason to bring it again.
      if (!list.runner() && !ownEngine(s.dataDir)) await engine();
      const [owner = '', title = ''] = repo.split('/');
      await add({ id: s.newId(), name: `${title.replace(/(?<!-GGUF)(-GGUF)+$/, '').replace(/(?<!-gguf)(-gguf)+$/, '')} ${version.name}`, engine: false, folder: path.join(list.folder(), owner, title), files: version.files });
    },
    /** Pauses a download, goes on with it, or gives it up with what came of it. */
    act: (id: string, action: DownloadAction): Promise<void> =>
      alone(async () => {
        const download = saved().find((d) => d.id === id);
        // Done or given up a moment ago: the page catches up by itself.
        if (!download || installing(id)) return;
        failed.delete(id);
        if (action === 'cancel') await giveUp(download);
        else {
          if (action === 'pause') {
            wanted = wanted.filter((one) => one !== id);
            halt(id);
          } else if (!wanted.includes(id)) wanted.push(id);
          tell(status(download));
        }
        next();
      }),
    /** Faber closes: what came stays, and waits for the person. An engine taking its place gets a moment to end. */
    async close(): Promise<void> {
      closed = true;
      wanted = [];
      running?.stop.abort();
      let done = (): void => {};
      const late = new Promise<void>((resolve) => void (done = resolve));
      const cancel = s.clock.after(CLOSE_MS, done);
      await Promise.race([task, late]);
      cancel();
      running = undefined;
    },
  };
};
