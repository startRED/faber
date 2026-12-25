// The commands whose files come from outside, on the real engine as a program: a search, a tool, the speech kit and one model
// from their own pins, a spoken sentence that comes back as words, and a picture of the web. Not a unit test: it uses the
// network and brings about 400 MB, all in a new folder it deletes at the end. Windows only: its own voice says the sentence.
// The speech kit needs uv and Python 3.12. By hand:
//   node tests/node/engine/real_commands.ts <an existing folder> <the folder of uv> <the folder of Python>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { Engine } from '../../../scripts/compare/engine.mjs';
import type { DictationPiece, DictationStarted, DictationStatus, OpenHit, ToolRow } from '../../../src/shared/host.ts';

const [parent, ...programs] = process.argv.slice(2);
if (parent === undefined) throw new Error('Say which folder to work in.');
const base = mkdtempSync(join(realpathSync(parent), 'real-commands-'));
for (const name of ['data', 'tmp', 'home']) mkdirSync(join(base, name));
const say = (text: string): void => console.log(`${(performance.now() / 1000).toFixed(1)} s  ${text}`);

const system = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
const direct = Object.fromEntries(['FABER_SETUP_SOURCE', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].map((name) => [name, undefined]));
const engine = new Engine('ts', base, [], undefined, { ...direct, PATH: [...programs, system].join(delimiter) });
const ask = async <T>(command: string, args: object = {}): Promise<T> => {
  const said = (await engine.call(command, args, undefined, 900_000)) as { ok: T } | { error: unknown };
  if ('error' in said) throw new Error(`${command}: ${JSON.stringify(said.error)}`);
  return said.ok;
};
const row = async (id: string): Promise<ToolRow> => (await ask<ToolRow[]>('tools_list')).find((one) => one.id === id) ?? assert.fail(`${id} is not in the catalog`);

/** The sentence as the microphone sends it: 16 kHz, one channel, 16 bits, without the header of the file. */
const spoken = (sentence: string): Buffer => {
  const file = join(base, 'tmp', 'said.wav');
  const script = `Add-Type -AssemblyName System.Speech; $v = New-Object System.Speech.Synthesis.SpeechSynthesizer; $f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, 'Sixteen', 'Mono'); $v.SetOutputToWaveFile('${file}', $f); $v.Speak('${sentence}'); $v.Dispose()`;
  execFileSync(join(system, 'WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-Command', script]);
  const wav = readFileSync(file);
  return wav.subarray(wav.indexOf('data') + 8);
};
const dictate = async (pcm: Buffer): Promise<{ model: string; text: string }> => {
  const { session, model } = await ask<DictationStarted>('dictation_start', { appLanguage: 'en', hints: [] });
  const { text } = await ask<DictationPiece>('dictation_piece', { session, seq: 0, pcm: pcm.toString('base64') });
  await ask('dictation_end', { session, release: true });
  return { model, text };
};

try {
  await engine.started();
  const hits = await ask<OpenHit[]>('tools_search', { query: 'playwright' });
  assert.ok(hits.length > 0);
  say(`tools_search: ${hits.length} answers for playwright`);

  const skill = 'systematic-debugging';
  const text = join(base, 'data/tools/plugin/skills', skill, 'SKILL.md');
  await ask('tools_install', { id: skill });
  const first = readFileSync(text, 'utf8');
  await ask('tools_remove', { id: skill });
  assert.ok(!existsSync(text) && !(await row(skill)).installed);
  await ask('tools_restore', { id: skill });
  assert.equal(readFileSync(text, 'utf8'), first);
  assert.ok((await row(skill)).enabled);
  say(`tools_install and tools_restore: ${skill}, ${first.length} characters`);

  await ask('media_enter', { id: 'any' });
  assert.match(await ask<string>('media_grant_web', { id: 'any', url: 'https://github.githubassets.com/favicons/favicon.png' }), /^[0-9a-f]{32}$/);
  say('media_grant_web: a picture of github.com');

  await ask('tools_install', { id: 'faster-whisper' });
  assert.ok((await row('faster-whisper')).installed);
  assert.ok((await ask<DictationStatus>('dictation_status', { appLanguage: 'en' })).kit.installed);
  say('tools_install: the speech kit');
  const pcm = spoken('The bread is ready and the oven is still warm.');
  for (const model of ['tiny', 'base']) {
    if (model !== 'tiny') await ask('dictation_model_install', { id: model });
    const heard = await dictate(pcm);
    say(`dictation with ${heard.model}: ${heard.text}`);
    assert.equal(heard.model, model);
    assert.match(heard.text, /bread is ready.*oven is still warm/i);
  }
  assert.deepEqual(readdirSync(join(base, 'data/dictation/clips')), []);
} finally {
  say(`the engine ended with ${await engine.stop()}`);
  if (engine.stderr) console.log(engine.stderr);
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
