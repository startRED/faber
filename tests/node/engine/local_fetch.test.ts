// The downloads over a site that is only a function: the real addresses are asked, with the real rules about them, and no
// request leaves this program.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { AppEvent } from '../../../src/shared/screen.ts';
import type { SavedDownload } from '../../../src/shared/store.ts';
import { engineFiles, SERVER } from '../../../src/store/local_models/pc.ts';
import { partOf } from '../../../src/store/local_models.ts';
import { localFetches } from '../../../src/engine/local/fetch.ts';
import { localList } from '../../../src/engine/local/list.ts';
import { zipOf } from '../projects/support/tool_files.ts';
import { gguf, keyOf, type LocalDesk, localDesk, until } from './support/local_desk.ts';

const sum = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const PAGE = 'https://huggingface.co/api/models/maker/Big-8B-GGUF';
const FIRST = 'https://huggingface.co/maker/Big-8B-GGUF/resolve/main/Q4/Big-Q4_K_M-00001-of-00002.gguf';
const SECOND = FIRST.replace('00001-of', '00002-of');

/** The first answer of an address in `cuts` breaks after that many bytes; one in `holds` waits there until it is let go. */
const site = () => {
  const pages = new Map<string, Uint8Array>();
  const cuts = new Map<string, number>();
  const holds = new Map<string, number>();
  /** These are not there any more after the connection broke. */
  const leaving = new Set<string>();
  /** Each request for a file: its address and the byte it started at. The first bytes alone, for the names, do not count. */
  const asked: [string, number][] = [];
  const request = (async (at: string, init?: RequestInit) => {
    const url = at.split('?')[0]!;
    const range = /bytes=(\d+)-(\d*)/.exec(new Headers(init?.headers).get('range') ?? '');
    const from = Number(range?.[1] ?? 0);
    const whole = pages.get(url);
    if (url.endsWith('.gguf') && range?.[2] === '') asked.push([url, from]);
    if (!whole) return new Response(null, { status: 404 });
    const body = whole.subarray(from, range?.[2] ? Number(range[2]) + 1 : undefined);
    const cut = cuts.get(url);
    cuts.delete(url);
    if (cut !== undefined && leaving.has(url)) pages.delete(url);
    const signal = init?.signal;
    async function* bytes(): AsyncGenerator<Uint8Array> {
      const stops = Math.min(cut ?? body.length, holds.get(url) ?? body.length);
      yield body.subarray(0, stops);
      if (cut !== undefined) throw new Error('the connection ended');
      while (holds.has(url) && !signal?.aborted) await new Promise((done) => setTimeout(done, 5));
      signal?.throwIfAborted();
      yield body.subarray(stops);
    }
    return new Response(ReadableStream.from(bytes()), { status: range ? 206 : 200, headers: { 'content-length': String(body.length) } });
  }) as typeof fetch;
  /** The page of the one model, whose parts are these now. */
  const announce = (parts: readonly Uint8Array[]): void => {
    const siblings = parts.map((part, i) => {
      const url = [FIRST, SECOND][i]!;
      pages.set(url, part);
      return { rfilename: url.split('/main/')[1], size: part.length, lfs: { sha256: sum(part) } };
    });
    pages.set(PAGE, Buffer.from(JSON.stringify({ gated: false, siblings })));
  };
  return { pages, cuts, holds, leaving, asked, request, announce };
};
type Site = ReturnType<typeof site>;

const downloads = (told: readonly AppEvent[]) => told.flatMap((e) => (e.type === 'localDownload' ? [e.download] : []));
const states = (desk: LocalDesk): [string, string | undefined][] => downloads(desk.told).map((d) => [d.state, d.error]);
const ends = (desk: LocalDesk, state: string, error?: string) => until(`it ends ${state}`, () => states(desk).at(-1)?.[0] === state && states(desk).at(-1)?.[1] === error);
const length = (file: string): number => statSync(file, { throwIfNoEntry: false })?.size ?? 0;
/** Where the first file of the first download waits. */
const partIn = (desk: LocalDesk): string => {
  const download = desk.saved().downloads![0]!;
  return partOf(download, download.files[0]!)!;
};
const BIG = { repo: 'maker/Big-8B-GGUF', version: 'Q4_K_M' };

const withSite = (run: (desk: LocalDesk, web: Site, parts: [Buffer, Buffer]) => Promise<void>, free: number | null = null) => async (): Promise<void> => {
  const web = site();
  const desk = await localDesk({ parts: { reach: { version: '9.9.9', request: web.request }, free: async () => free } });
  try {
    const parts: [Buffer, Buffer] = [Buffer.concat([gguf({ 'big.context_length': 40_960 }), Buffer.alloc(300_000, 7)]), Buffer.alloc(200_000, 9)];
    web.announce(parts);
    await run(desk, web, parts);
  } finally {
    web.holds.clear();
    await desk.over();
  }
};

test('a model goes on where the connection ended, reuses a part already here and joins the list', withSite(async (desk, web, parts) => {
  const folder = path.join(desk.dir, 'models');
  desk.keep({ folder });
  desk.write('models/someone/Else/Else-Q8_0-00002-of-00002.gguf', parts[1]);
  assert.deepEqual(await desk.call('search_local_models', { words: 'https://huggingface.co/maker/Big-8B-GGUF' }), [{ repo: 'maker/Big-8B-GGUF', downloads: 0, likes: 0 }]);
  const found = await desk.call('local_model_versions', { repo: 'maker/Big-8B-GGUF' });
  assert.deepEqual(found.map((v) => [v.name, v.size, 'files' in v]), [['Q4_K_M', parts[0].length + 200_000, false]]);

  web.cuts.set(FIRST, 120_000);
  await desk.call('download_local_model', { repo: 'https://huggingface.co/maker/Big-8B-GGUF', version: 'Q4_K_M' });
  await ends(desk, 'done');
  assert.deepEqual(web.asked, [[FIRST, 0], [FIRST, 120_000]], 'what came is not asked for again, nor the part already here');
  const place = path.join(folder, 'maker', 'Big-8B-GGUF', 'Q4');
  assert.deepEqual(parts.map((part, i) => part.equals(readFileSync(path.join(place, `Big-Q4_K_M-0000${i + 1}-of-00002.gguf`)))), [true, true]);
  assert.equal(readdirSync(place).length, 2, 'nothing half done stays');
  const view = await desk.call('local_models', {});
  assert.deepEqual([view.downloads, view.models.map((m) => [m.name, m.context])], [[], [['Big', 32_768]]]);
  assert.equal(await keyOf(Promise.resolve(desk.call('download_local_model', BIG))), 'error.localModel.already');
  assert.equal(await keyOf(Promise.resolve(desk.call('download_local_model', { ...BIG, version: 'Q9' }))), 'error.localModel.noVersions');
}));

test('a file that is not what the source announced never gets its name', withSite(async (desk, web, parts) => {
  web.pages.set(SECOND, Buffer.alloc(200_000, 8));
  await desk.call('download_local_model', BIG);
  await ends(desk, 'paused', 'error.localModel.digest');
  const view = await desk.call('local_models', {});
  assert.deepEqual([view.models.length, view.downloads.length], [0, 1]);
  const place = path.join(view.folder, 'maker', 'Big-8B-GGUF', 'Q4');
  assert.deepEqual(readdirSync(place), [path.basename(partIn(desk))], 'the wrong part left, and the right one waits under another name');

  // The source is right again: only the part that was wrong is brought.
  web.pages.set(SECOND, parts[1]);
  web.asked.length = 0;
  await desk.call('local_download', { id: view.downloads[0]!.id, action: 'resume' });
  await ends(desk, 'done');
  assert.deepEqual(web.asked, [[SECOND, 0]]);
}));

test('a file that came whole and is no model joins no list, and says so', withSite(async (desk, web) => {
  web.announce([Buffer.alloc(300_000, 7), Buffer.alloc(200_000, 9)]);
  await desk.call('download_local_model', BIG);
  await ends(desk, 'paused', 'error.localModel.file');
  assert.equal((await desk.call('local_models', {})).models.length, 0);
}));

test('a source that is gone waits for the person, who may give it up', withSite(async (desk, web) => {
  web.cuts.set(FIRST, 50_000);
  web.leaving.add(FIRST);
  await desk.call('download_local_model', BIG);
  await ends(desk, 'paused', 'error.localModel.network');
  assert.equal(length(partIn(desk)), 50_000, 'what came stays');
  const view = await desk.call('local_models', {});
  assert.equal(view.downloads[0]!.done, 50_000);
  await desk.call('local_download', { id: view.downloads[0]!.id, action: 'cancel' });
  assert.equal(states(desk).at(-1)![0], 'gone');
  assert.deepEqual((await desk.call('local_models', {})).downloads, []);
  await until('nothing of it stays', () => !existsSync(path.join(view.folder, 'maker')));
}));

const other = (desk: LocalDesk): SavedDownload => ({ id: 'other', name: 'Other', engine: false, folder: desk.dir, files: [{ path: 'o.gguf', url: 'https://huggingface.co/o.gguf', size: 9, sha256: sum(Buffer.from('o')) }] });

test('a pause stops the one that is coming, even after another in line was given up', withSite(async (desk, web, parts) => {
  web.holds.set(FIRST, 120_000);
  await desk.call('download_local_model', BIG);
  const part = partIn(desk);
  await until('the first bytes are here', () => length(part) === 120_000);
  assert.ok(desk.port.working(), 'an update by itself would cut it');
  // Another one waits in line, as the page of a second model would leave it.
  desk.keep({ downloads: [...desk.saved().downloads!, other(desk)] });
  await desk.call('local_download', { id: 'other', action: 'resume' });
  assert.equal(states(desk).at(-1)![0], 'waiting');
  await desk.call('local_download', { id: 'other', action: 'cancel' });
  const { id } = desk.saved().downloads![0]!;
  await desk.call('local_download', { id, action: 'pause' });
  assert.equal(desk.port.working(), false);
  web.holds.clear();
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(length(part), 120_000, 'nothing comes while it is paused');

  web.asked.length = 0;
  await desk.call('local_download', { id, action: 'resume' });
  await ends(desk, 'done');
  assert.deepEqual(web.asked, [[FIRST, 120_000], [SECOND, 0]]);
  assert.ok(parts[0].equals(readFileSync(desk.saved().models[0]!.file)));
}));

test('a model the site changed starts again, and never writes to the one the person has', withSite(async (desk, web, parts) => {
  desk.keep({ folder: path.join(desk.dir, 'models') });
  const own = desk.write('models/someone/Else/Else-Q8_0.gguf', parts[0]);
  web.holds.set(SECOND, 50_000);
  await desk.call('download_local_model', BIG);
  const old = partIn(desk);
  await until('the first part is linked and the second is coming', () => states(desk).at(-1)?.[0] === 'running');
  assert.equal(length(old), parts[0].length);

  const changed = [Buffer.concat([parts[0], Buffer.alloc(1000, 5)]), parts[1]];
  web.announce(changed);
  await desk.call('download_local_model', BIG);
  web.holds.clear();
  assert.equal(desk.saved().downloads!.length, 1, 'one line for one model');
  await ends(desk, 'done');
  assert.ok(changed[0]!.equals(readFileSync(desk.saved().models.find((m) => m.name === 'Big')!.file)));
  assert.ok(parts[0].equals(readFileSync(own)), "the person's own file is as it was");
  assert.equal(existsSync(old), false, 'what came of the old one left');
}));

test('a file already there with other words is not written over, and a full disk is said before the first byte', async () => {
  await withSite(async (desk) => {
    const own = desk.write('data/local-models/maker/Big-8B-GGUF/Q4/Big-Q4_K_M-00001-of-00002.gguf', 'mine');
    await desk.call('download_local_model', BIG);
    await ends(desk, 'paused', 'error.localModel.exists');
    assert.equal(readFileSync(own, 'utf8'), 'mine');
  })();
  await withSite(async (desk, web) => {
    await desk.call('download_local_model', BIG);
    await ends(desk, 'paused', 'error.localModel.space');
    assert.deepEqual(web.asked, []);
  }, 1024 * 1024)();
});

test('Faber closed in the middle keeps what came, and nothing goes on by itself', withSite(async (desk, web) => {
  web.holds.set(FIRST, 120_000);
  await desk.call('download_local_model', BIG);
  const part = partIn(desk);
  await until('the first bytes are here', () => length(part) === 120_000);
  await desk.port.stop();
  assert.deepEqual([length(part), desk.port.working(), desk.saved().downloads!.length], [120_000, false, 1]);
  assert.equal((await desk.call('local_models', {})).downloads[0]!.state, 'paused');
}));

test('the engine comes whole and is the one that runs', { skip: engineFiles('d', { memory: 0, graphics: 0, cuda: false }) === undefined }, withSite(async (desk, web) => {
  // The real one has fixed digests: another in its place is refused, and leaves nothing.
  const pinned = engineFiles(desk.services.dataDir, { memory: 0, graphics: 0, cuda: false })!;
  await desk.call('install_local_engine', {});
  await ends(desk, 'paused', 'error.localModel.network');
  assert.deepEqual([desk.saved().downloads![0]!.folder, desk.saved().downloads![0]!.files], [pinned.folder, pinned.files]);
  await desk.call('local_download', { id: desk.saved().downloads![0]!.id, action: 'cancel' });

  const fetched = async (zip: Buffer, build: string): Promise<string> => {
    const url = `https://github.com/ggml-org/llama.cpp/releases/download/${build}/engine.zip`;
    web.pages.set(url, zip);
    const folder = path.join(desk.services.dataDir, 'faber-trust', 'local-engine', `${build}-cuda`);
    const s = desk.services as never;
    const parts = { home: null, pc: async () => ({ memory: 0, graphics: 0, cuda: false }), reach: { version: '1', request: web.request }, tries: 1, wait: async () => {}, free: async () => null };
    await localFetches(s, parts, localList(s, parts)).add({ id: build, name: 'llama.cpp', engine: true, folder, files: [{ path: 'engine.zip', url, size: zip.length, sha256: sum(zip) }] });
    return folder;
  };
  desk.keep({ engine: path.join(desk.dir, 'gone.exe') });
  const target = await fetched(zipOf([[SERVER, 'engine']]), 'b99999');
  await ends(desk, 'done');
  const view = await desk.call('local_models', {});
  assert.deepEqual([view.engine, view.chosen, view.downloads], [path.join(target, SERVER), null, []]);
  assert.deepEqual(readdirSync(target), [SERVER], 'the archive is gone');

  // An archive whose names leave its folder changes nothing, on the disk or in what runs.
  const bad = await fetched(zipOf([[SERVER, 'other'], ['../../escaped.txt', 'x']]), 'b99998');
  await ends(desk, 'paused', 'error.localModel.engineInstall');
  assert.deepEqual([existsSync(path.join(bad, SERVER)), existsSync(path.join(desk.services.dataDir, 'faber-trust', 'escaped.txt'))], [false, false]);
  assert.equal(readFileSync(path.join(target, SERVER), 'utf8'), 'engine');
}));
