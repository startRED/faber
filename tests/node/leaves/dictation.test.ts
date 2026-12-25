import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { decodePiece, Dictation, type Launch, MAX_PIECE_SECONDS, threads, workerEnv } from '../../../src/engine/dictation/index.ts';
import { hotwords } from '../../../src/engine/dictation/hints.ts';
import { choose, install, installed, MODELS, sweepStaging } from '../../../src/engine/dictation/models.ts';
import { BYTES_PER_SECOND, header } from '../../../src/engine/dictation/wav.ts';
import { queue } from '../../../src/engine/dictation/lines.ts';
import { languageFor, statusOf } from '../../../src/host/dictation.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { temporaryFolder } from '../temp.ts';

interface Seen {
  requests: { language: string | null; hotwords: string; bytes: number }[];
  started: number;
  ended: number;
}
const rig = (mode: 'hears' | 'silent' | 'hangs' | 'fails' = 'hears') => {
  const data = temporaryFolder('dictation');
  const clock = testClock();
  const seen: Seen = { requests: [], started: 0, ended: 0 };
  const service = new Dictation({
    data,
    clock,
    idle: 60_000,
    machine: () => ({ cores: 8, freeMb: 8000 }),
    kit: async () => ({ root: join(data, 'kit'), python: 'python' }),
    write: async (path, bytes) => writeFileSync(path, bytes, { flag: 'wx' }),
    spawn: async (launch: Launch) => {
      seen.started += 1;
      const lines = queue();
      lines.push(mode === 'fails' ? '{"event":"failed"}' : '{"event":"ready"}');
      return {
        next: lines.next,
        end: () => {
          seen.ended += 1;
          lines.close();
        },
        send(line) {
          const request = JSON.parse(line) as { id: number; clip: string; language: string | null; hotwords: string };
          seen.requests.push({ language: request.language, hotwords: request.hotwords, bytes: readFileSync(join(launch.clips, request.clip)).length });
          if (mode !== 'hangs') lines.push(JSON.stringify({ id: request.id, ok: true, text: mode === 'silent' ? '' : ' ola mundo ', language: 'pt' }));
        },
      };
    },
  });
  const clips = (): number => (existsSync(join(data, 'dictation', 'clips')) ? readdirSync(join(data, 'dictation', 'clips')).length : 0);
  return { data, clock, seen, service, clips };
};
const wish = { language: 'pt', model: undefined, hints: ['Sidebar.tsx', 'Composer.tsx'] };
const audio = (seconds: number): Uint8Array => new Uint8Array((Math.floor(seconds * BYTES_PER_SECOND) >> 1) << 1).fill(1);
const settled = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done));
};

test('a piece goes to the worker as a clip with the hints, and the clip is gone after', async () => {
  const { service, seen, clips } = rig();
  const started = await service.start(wish);
  assert.deepEqual([started.model, started.language, started.better], ['tiny', 'pt', true]);
  assert.deepEqual(await service.piece(started.session, 3, audio(2)), { seq: 3, text: 'ola mundo', heard: true, language: 'pt' });
  assert.deepEqual(seen.requests, [{ language: 'pt', hotwords: 'Sidebar.tsx, Composer.tsx', bytes: 44 + 64_000 }]);
  assert.equal(clips(), 0);
  await service.shutdown();
});

test('silence is nothing heard, and auto language is left to the worker', async () => {
  const { service, seen } = rig('silent');
  const started = await service.start({ ...wish, language: 'auto' });
  assert.equal((await service.piece(started.session, 0, audio(1))).heard, false);
  assert.equal(seen.requests[0]!.language, null);
  await service.shutdown();
});

test('bad pieces, stale sessions and too much speech are refused before a clip is written', async () => {
  const { service, clips } = rig();
  await assert.rejects(service.piece('none', 0, audio(1)), { key: 'error.dictation.session' });
  const { session } = await service.start(wish);
  await assert.rejects(service.piece('other', 0, audio(1)), { key: 'error.dictation.session' });
  await assert.rejects(service.piece(session, 0, new Uint8Array(0)), { key: 'error.dictation.failed' });
  await assert.rejects(service.piece(session, 0, new Uint8Array(3)), { key: 'error.dictation.failed' });
  await assert.rejects(service.piece(session, 0, audio(36)), { key: 'error.dictation.tooLong' });
  for (let seq = 0; seq < 10; seq += 1) await service.piece(session, seq, audio(30));
  await assert.rejects(service.piece(session, 10, audio(10)), { key: 'error.dictation.tooLong' });
  assert.equal(clips(), 0);
  await assert.rejects(service.start({ ...wish, language: 'xx' }), { key: 'error.dictation.language' });
  await service.shutdown();
});

test('the worker stays while a session is open, ends after the idle time, and a release ends it at once', async () => {
  const { service, clock, seen } = rig();
  const first = await service.start(wish);
  clock.tick(200_000);
  assert.equal(service.loaded, 'tiny');
  await service.end(first.session, false);
  clock.tick(30_000);
  assert.equal(service.loaded, 'tiny');
  clock.tick(40_000);
  assert.deepEqual([service.loaded, seen.ended], [null, 1]);
  const second = await service.start(wish);
  await service.end('another', true);
  assert.equal(service.loaded, 'tiny', 'the end of another session ends nothing');
  await service.end(second.session, true);
  assert.deepEqual([service.loaded, seen.started, seen.ended], [null, 2, 2]);
});

test('a worker that never says ready, or stops answering, is ended and leaves no clip', async () => {
  const failed = rig('fails');
  await assert.rejects(failed.service.start(wish), { key: 'error.dictation.start' });
  assert.deepEqual([failed.service.loaded, failed.seen.ended], [null, 1]);
  const { service, clock, clips, seen } = rig('hangs');
  const { session } = await service.start(wish);
  const piece = assert.rejects(service.piece(session, 0, audio(2)), { key: 'error.dictation.failed' });
  for (let i = 0; i < 100 && seen.requests.length === 0; i += 1) await settled();
  clock.tick(150_000);
  await piece;
  assert.deepEqual([service.loaded, clips()], [null, 0]);
});

test('clips a stopped Faber left are swept, the worker gets only what it needs, and a long phrase is not decoded', async () => {
  const { service, data, clips } = rig();
  mkdirSync(join(data, 'dictation', 'clips'), { recursive: true });
  writeFileSync(join(data, 'dictation', 'clips', 'old.wav'), 'x');
  await service.shutdown();
  assert.equal(clips(), 0);
  assert.deepEqual([1, 2, 4, 8, 16, 64].map(threads), [2, 2, 2, 4, 8, 8]);
  assert.deepEqual(workerEnv(['Path', 'SECRET', 'SystemRoot'], 'h'), { SECRET: null, HOME: 'h', USERPROFILE: 'h', TEMP: 'h', TMP: 'h', TMPDIR: 'h' });
  const longest = Buffer.alloc(MAX_PIECE_SECONDS * BYTES_PER_SECOND, 1).toString('base64');
  assert.equal(decodePiece(longest).length, MAX_PIECE_SECONDS * BYTES_PER_SECOND);
  assert.throws(() => decodePiece('!'.repeat(longest.length + 4)), { key: 'error.dictation.tooLong' });
  assert.throws(() => decodePiece('not base64!'), { key: 'error.dictation.failed' });
  assert.equal(Buffer.from(header(10)).readUInt32LE(4), 46);
});

test('hints are cleaned, without repeats, and fit one request', () => {
  assert.equal(hotwords(['  a\tb ', 'A B', ',x,y,', '...', 'z'.repeat(60)]), `a b, x y, ${'z'.repeat(48)}`);
  assert.ok(hotwords(Array.from({ length: 100 }, (_, i) => `word-number-${i}`)).length <= 400);
});

test('the model follows the computer, the language and what is installed', () => {
  assert.equal(choose(undefined, ['tiny', 'base', 'small', 'medium'], 8, 8000, 'en')?.id, 'small');
  assert.equal(choose('medium', ['tiny', 'medium'], 8, 8000, 'en')?.id, 'medium');
  assert.equal(choose(undefined, ['medium'], 1, 100, 'pt')?.id, 'medium', 'the smallest there is, when all are above the ceiling');
  assert.equal(choose(undefined, [], 8, 8000, 'en'), undefined);
  assert.equal(languageFor({}, 'pt-BR'), 'pt');
  assert.equal(languageFor({ dictation: { language: 'fr' } }, 'pt-BR'), 'fr');
  assert.equal(languageFor({}, 'ja-JP'), 'auto');
  const status = statusOf({}, 'en', ['tiny'], null, { cores: 8, freeMb: 8000 }, { available: true, uv: false, size: 5 });
  assert.deepEqual([status.kit.installed, status.chosen, status.models.map((m) => m.recommended)], [true, 'tiny', [false, false, true, false]]);
});

test('a model is downloaded from a loopback source only when its size and digest are the pinned ones', async () => {
  const data = temporaryFolder('models');
  const base = MODELS[1]!;
  await assert.rejects(install(data, base, '1', 'http://example.com'), { key: 'error.tools.host' });
  const wrong = async (_url: string, path: string): Promise<string> => {
    writeFileSync(path, 'x');
    return 'no';
  };
  await assert.rejects(install(data, base, '1', 'http://127.0.0.1:1', wrong), { key: 'error.tools.digest' });
  assert.deepEqual(readdirSync(join(data, 'dictation', 'models')), [], 'the staging folder goes');
  assert.equal(await installed(data, base), false);
  mkdirSync(join(data, 'dictation', 'models', '.staging-old'));
  await sweepStaging(data, -60_000);
  assert.deepEqual(readdirSync(join(data, 'dictation', 'models')), []);
  await rm(data, { recursive: true, force: true });
});
