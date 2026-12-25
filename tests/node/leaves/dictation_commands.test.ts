// The voice commands as the screen sends them: a model that arrives from a server, and speech that comes back as words.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { AllHandlers } from '../../../src/contract/handlers.ts';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { dictationWith } from '../../../src/engine/dictation.ts';
import type { Launch } from '../../../src/engine/dictation/index.ts';
import { queue } from '../../../src/engine/dictation/lines.ts';
import { type Model, MODELS } from '../../../src/engine/dictation/models.ts';
import { installing } from '../../../src/engine/tools/install_hold.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { systemClock } from '../../../src/lib/clock.ts';
import type { DictationStarted, DictationStatus } from '../../../src/shared/host.ts';
import type { Settings } from '../../../src/shared/model.ts';
import { served } from '../served.ts';
import { temporaryFolder } from '../temp.ts';

/** The commands over a data folder, with a recogniser of the test's own in place of the kit's program. */
const world = (settings: Settings = {}) => {
  const data = temporaryFolder('voice');
  const asked: string[] = [];
  const launches: Launch[] = [];
  const heard: { language: string | null; hotwords: string; clip: Buffer }[] = [];
  const s = {
    dataDir: data, version: '0.0.0-test', test: true, shell: async (name: string) => void asked.push(name), clock: systemClock, store: { settings: { now: () => settings } },
    native: { writeUserOnly: async (path: string, bytes: Uint8Array) => writeFileSync(path, bytes, { flag: 'wx' }) },
    news: eventBus<EngineNews>((_, e) => {
      throw e;
    }),
  } as unknown as Services;
  const made = dictationWith({
    kit: async () => ({ root: join(data, 'kit'), python: 'python' }),
    facts: async () => ({ available: true, uv: true, size: 0 }),
    spawn: () => async (launch) => {
      launches.push(launch);
      const lines = queue();
      lines.push('{"event":"ready"}');
      return {
        next: lines.next,
        end: lines.close,
        send(line) {
          const { id, clip, language, hotwords } = JSON.parse(line) as { id: number; clip: string; language: string | null; hotwords: string };
          heard.push({ language, hotwords, clip: readFileSync(join(launch.clips, clip)) });
          lines.push(JSON.stringify({ id, ok: true, text: ` part ${id} `, language: 'pt' }));
        },
      };
    },
  })(s);
  const ask = async <N extends keyof AllHandlers>(name: N, args: Parameters<NonNullable<AllHandlers[N]>>[0]): Promise<unknown> =>
    ((made.handlers as AllHandlers)[name] as (args: unknown, call: unknown) => unknown)(args, { outside: false, checkRevoked: () => {} });
  return { data, ask, asked, launches, heard, stop: () => made.stop!() };
};

test('dictation_model_install brings a model from its server, and the next dictation uses it', async (t) => {
  const files = { 'config.json': '{"a":1}', 'model.bin': 'the weights' };
  const model: Model = { id: 'served', rank: 1, revision: '', files: Object.entries(files).map(([name, text]) => ({ name, sha256: createHash('sha256').update(text).digest('hex'), size: text.length })) };
  const spoiled: Model = { ...model, id: 'spoiled', files: model.files.map((file) => ({ ...file, sha256: '0'.repeat(64) })) };
  // Two more pins beside the real ones: those are too large for a test to serve.
  (MODELS as Model[]).push(model, spoiled);
  const site = await served(Object.fromEntries(Object.entries(files).map(([name, text]) => [`/${name}`, text])));
  process.env['FABER_SETUP_SOURCE'] = site.source;
  t.after(() => {
    delete process.env['FABER_SETUP_SOURCE'];
    (MODELS as Model[]).splice(-2);
  });
  const { data, ask, asked, launches, stop } = world({ dictation: { model: 'served' } });
  const folder = join(data, 'dictation', 'models');
  const shown = async (): Promise<boolean | undefined> => ((await ask('dictation_status', { appLanguage: 'en' })) as DictationStatus).models.find((one) => one.id === 'served')?.installed;
  assert.equal(await shown(), false);
  await ask('dictation_model_install', { id: 'served' });
  assert.deepEqual([asked, installing()], [['holdInstall', 'releaseInstall'], false], 'no update ends Faber meanwhile');
  assert.deepEqual(site.asked, ['/config.json', '/model.bin']);
  for (const [name, text] of Object.entries(files)) assert.equal(readFileSync(join(folder, 'served', name), 'utf8'), text);
  assert.equal(await shown(), true);
  await assert.rejects(ask('dictation_model_install', { id: 'spoiled' }), { key: 'error.tools.digest' });
  assert.deepEqual(readdirSync(folder), ['served'], 'nothing of the refused one stays');
  assert.equal(((await ask('dictation_start', { appLanguage: 'en', hints: [] })) as DictationStarted).model, 'served');
  assert.equal(launches[0]?.model, join(folder, 'served'));
  await ask('dictation_model_remove', { id: 'served' });
  assert.ok(!existsSync(join(folder, 'served')));
  await stop();
});

test('dictation_start and dictation_piece turn what the microphone sent into words, piece by piece', async () => {
  const { data, ask, heard, stop } = world({ dictation: { words: ['Faber'] } });
  const { session, language } = (await ask('dictation_start', { appLanguage: 'pt-BR', hints: ['Composer.tsx'] })) as DictationStarted;
  assert.equal(language, 'pt');
  const said = [1, 2].map((byte) => Buffer.alloc(32_000, byte));
  for (const [seq, pcm] of said.entries()) {
    const answer = (await ask('dictation_piece', { session, seq, pcm: pcm.toString('base64') })) as { seq: number; text: string; heard: boolean };
    assert.deepEqual([answer.seq, answer.heard, /^part \d+$/.test(answer.text)], [seq, true, true], answer.text);
  }
  assert.deepEqual(heard.map(({ language: spoken, hotwords }) => [spoken, hotwords]), [['pt', 'Faber, Composer.tsx'], ['pt', 'Faber, Composer.tsx']]);
  heard.forEach(({ clip }, i) => assert.ok(clip.subarray(44).equals(said[i]!), 'the clip holds exactly what was said'));
  assert.deepEqual(readdirSync(join(data, 'dictation', 'clips')), []);
  await ask('dictation_end', { session, release: true });
  await assert.rejects(ask('dictation_piece', { session, seq: 2, pcm: said[0]!.toString('base64') }), { key: 'error.dictation.session' });
  await stop();
});
