import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Dictation } from '../../../src/engine/dictation/index.ts';
import { downloadSize, find, installed, type Model, modelDir, MODELS, recommended, sweepStaging, url } from '../../../src/engine/dictation/models.ts';
import { header, sweep } from '../../../src/engine/dictation/wav.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { temporaryFolder } from '../temp.ts';

test('the recommended model follows the cores, the free memory and the language, and medium is never picked', () => {
  for (const [cores, mb, language, model] of [
    [16, 12_000, 'pt', 'small'], [8, 2_000, 'en', 'base'], [8, 2_000, 'pt', 'small'], [8, 2_000, 'auto', 'small'],
    [2, 8_000, 'en', 'base'], [1, 8_000, 'pt', 'tiny'], [8, 900, 'pt', 'tiny'], [64, 100_000, 'pt', 'small'],
  ] as const) assert.equal(recommended(cores, mb, language), model, `${cores} ${mb} ${language}`);
});

test('a download staging folder touched a moment ago is left, an old one is swept, and an installed model stays', async () => {
  const data = temporaryFolder('dictation-sweep');
  const models = join(data, 'dictation', 'models');
  for (const name of ['.staging-dead', 'small', '.staging-live']) mkdirSync(join(models, name), { recursive: true });
  const old = new Date(Date.now() - 2 * 3600_000);
  utimesSync(join(models, '.staging-dead'), old, old);
  await sweepStaging(data, 3600_000);
  assert.deepEqual(readdirSync(models).sort(), ['.staging-live', 'small']);
});

test('every pinned model file has its size and digest and comes from the model’s own repository at its revision', () => {
  for (const model of MODELS.filter((m) => m.files.length > 0)) {
    assert.match(model.revision, /^[0-9a-f]{40}$/);
    assert.ok(model.files.some((f) => f.name === 'model.bin'));
    for (const file of model.files) {
      assert.match(file.sha256, /^[0-9a-f]{64}$/, `${model.id} ${file.name}`);
      assert.ok(file.size > 0);
      assert.equal(url(model, file), `https://huggingface.co/Systran/faster-whisper-${model.id}/resolve/${model.revision}/${file.name}`);
    }
  }
  assert.equal(downloadSize(find('base')!), 2_309 + 145_217_532 + 2_203_239 + 459_861);
  assert.equal(downloadSize(find('tiny')!), 0);
});

test('a model counts as installed only while every file is the pinned one, other bytes of the same size included', async () => {
  const data = temporaryFolder('dictation-pinned');
  const contents = [['config.json', '{}'], ['model.bin', 'weights']] as const;
  const model: Model = { id: 'fixture', rank: 1, revision: '', files: contents.map(([name, text]) => ({ name, sha256: createHash('sha256').update(text).digest('hex'), size: text.length })) };
  assert.equal(await installed(data, model), false);
  mkdirSync(modelDir(data, model), { recursive: true });
  for (const [name, text] of contents) writeFileSync(join(modelDir(data, model), name), text);
  assert.equal(await installed(data, model), true);
  assert.ok(existsSync(join(modelDir(data, model), '.verified')));
  const swapped = join(modelDir(data, model), 'model.bin');
  writeFileSync(swapped, 'WEIGHTS');
  // A second on: Windows file times move in ticks, and a rewrite within one would keep the stamp's time.
  const later = new Date(Date.now() + 1000);
  utimesSync(swapped, later, later);
  assert.equal(await installed(data, model), false);
});

test('without the voice kit, starting to dictate says to install it', async () => {
  const data = temporaryFolder('dictation-nokit');
  const service = new Dictation({ data, clock: testClock(), idle: 1, kit: async () => undefined, write: async () => {}, spawn: () => assert.fail('nothing is started') });
  await assert.rejects(service.start({ language: 'pt', model: undefined, hints: [] }), { key: 'error.dictation.notInstalled' });
  assert.deepEqual(await service.installed(), []);
});

test('the clip header says 16 kHz, one channel, 16-bit and the length of the samples', () => {
  const h = Buffer.from(header(64_000));
  assert.equal(h.toString('latin1', 0, 4), 'RIFF');
  assert.deepEqual([h.readUInt32LE(4), h.readUInt32LE(24), h.readUInt16LE(22), h.readUInt16LE(34), h.readUInt32LE(40)], [36 + 64_000, 16_000, 1, 16, 64_000]);
});

test('the sweep of leftover clips removes only .wav files, never other files or folders', async () => {
  const folder = temporaryFolder('dictation-clips');
  writeFileSync(join(folder, 'a.wav'), 'x');
  writeFileSync(join(folder, 'keep.txt'), 'x');
  mkdirSync(join(folder, 'sub.wav'));
  await sweep(folder);
  assert.deepEqual(readdirSync(folder).sort(), ['keep.txt', 'sub.wav']);
});

test('the recogniser script stays offline, reads a clip only by its name in the folder and writes only the protocol', () => {
  const script = readFileSync(new URL('../../../src/engine/dictation/worker.py', import.meta.url), 'utf8');
  for (const needed of ['HF_HUB_OFFLINE', 'local_files_only=True', 'os.path.basename(name)', 'sys.stdout = sys.stderr']) assert.ok(script.includes(needed), needed);
  for (const never of ['urllib', 'requests', 'socket', 'print(']) assert.ok(!script.includes(never), never);
});
