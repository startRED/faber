import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { realDisk } from '../../../src/lib/files.ts';
import { keyedMutex } from '../../../src/lib/mutex.ts';
import { settingsFile } from '../../../src/store/settings.ts';
import { settingsTrust } from '../../../src/store/settings_trust.ts';
import type { Settings } from '../../../src/shared/model.ts';
import { failingDisk } from './support.ts';

const folder = (): Promise<string> => mkdtemp(path.join(process.env.FABER_TEST_TMP ?? tmpdir(), 'settings-'));
/** The store's file, read again each time as after a change from outside. */
const opened = async (dir: string, disk = realDisk) => {
  const file = await settingsFile(dir, disk, keyedMutex());
  return { settings: () => file.checked().catch(() => file.now()), saveSettings: (next: Settings) => file.change(() => next) };
};
const holding = async (text: string | Uint8Array) => {
  const dir = await folder();
  await writeFile(path.join(dir, 'settings.json'), text);
  return { dir, store: await opened(dir) };
};

test('settings that cannot be understood ask before every change, and a missing file keeps full access', async () => {
  const none = await opened(await folder());
  assert.equal((await none.settings()).permissions, undefined);
  assert.equal((await none.settings()).grantsEpoch, undefined);
  for (const [text, expected] of [
    ['{"language":"de"}', undefined],
    ['{"permissions":null}', undefined],
    ['{"permissions":"acceptEdits"}', 'acceptEdits'],
    ['{ this is not json', 'ask'],
    ['', 'ask'],
    ['null', 'ask'],
    ['[]', 'ask'],
    ['\ufeff{"permissions":"dontAsk"}', 'ask'],
    ['{"permissions":"someModeANewerBuildWrote"}', 'ask'],
    ['{"permissions":"plan","webSearch":"somethingNew"}', 'ask'],
    ['{"permissions":"dontAsk","verbosity":"somethingOld"}', 'ask'],
    ['{"permissions":"ask","permissions":"dontAsk"}', 'ask'],
    ['{"permissions":"ask","permi\\u0073sions":"dontAsk"}', 'ask'],
    ['{"permissions":"dontAsk","appearance":{"permissions":"ask"}}', 'dontAsk'],
  ] as const) {
    assert.equal((await (await holding(text)).store.settings()).permissions, expected, text);
  }
  assert.equal((await (await holding(Uint8Array.from([0x7b, 0xff, 0x7d]))).store.settings()).permissions, 'ask');
});

test('a number out of range never keeps full access, nor an earlier grant', async () => {
  for (const wrong of ['"terminalFontSize":300', '"terminalFontSize":-1', '"terminalFontSize":13.5', '"terminalFontSize":13.0', '"terminalScrollback":4294967296', '"terminalScrollback":1e400']) {
    const { store } = await holding(`{"permissions":"dontAsk","grantsEpoch":"old","permissionsRevision":"old",${wrong}}`);
    const read = await store.settings();
    assert.equal(read.permissions, 'ask', wrong);
    assert.match(read.grantsEpoch ?? '', /^[0-9a-f]{64}$/);
    assert.equal(read.permissionsRevision, read.grantsEpoch);
  }
  const { store } = await holding('{"permissions":"dontAsk","grantsEpoch":"old","terminalFontSize":255}');
  assert.deepEqual(await store.settings(), { permissions: 'dontAsk', grantsEpoch: 'old', terminalFontSize: 255 });
});

test('a settings file that is a folder asks too', async () => {
  const dir = await folder();
  await mkdir(path.join(dir, 'settings.json'));
  assert.equal((await (await opened(dir)).settings()).permissions, 'ask');
});

test('the new epoch stands until a save puts it on the disk, even when the file is mended meanwhile', async () => {
  const { dir, store } = await holding('{ damaged');
  const first = await store.settings();
  assert.equal((await store.settings()).grantsEpoch, first.grantsEpoch, 'one epoch, not one a read');
  await writeFile(path.join(dir, 'settings.json'), '{"permissions":"dontAsk","grantsEpoch":"old"}');
  const mended = await store.settings();
  assert.deepEqual([mended.permissions, mended.grantsEpoch], ['dontAsk', first.grantsEpoch], 'an old grant does not come back with the file');
  await store.saveSettings({ ...mended, permissions: 'acceptEdits' });
  await writeFile(path.join(dir, 'settings.json'), '{"grantsEpoch":"later"}');
  assert.equal((await store.settings()).grantsEpoch, 'later');
});

test('a save that fails keeps the epoch in force and the old file', async () => {
  const { dir, store: _ } = await holding('{ damaged');
  const store = await opened(dir, failingDisk(1));
  const { grantsEpoch } = await store.settings();
  await assert.rejects(store.saveSettings({ permissions: 'dontAsk' }), { key: 'error.store.full' });
  assert.equal(await readFile(path.join(dir, 'settings.json'), 'utf8'), '{ damaged');
  assert.equal((await store.settings()).grantsEpoch, grantsEpoch);
});

test('the removed setting of older versions becomes the reply style, once', async () => {
  for (const [old, style] of [['low', 'short'], ['high', 'explained'], ['medium', 'default'], ['default', 'default']] as const) {
    const { dir, store } = await holding(`{"verbosity":"${old}"}`);
    assert.deepEqual(await store.settings(), { replyStyle: style });
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, 'settings.json'), 'utf8')), { replyStyle: style });
  }
  const { store } = await holding('{"verbosity":"low","replyStyle":"own"}');
  assert.equal((await store.settings()).replyStyle, 'own');
});

test('lists and words edited on the disk are read as the screen would have saved them', async () => {
  const { store } = await holding(JSON.stringify({ programsOutOfReach: ['C:\\x\\A.EXE', 'a.exe'], replyStyleText: '  short\u0007  ' }));
  assert.deepEqual(await store.settings(), { programsOutOfReach: ['a.exe'], replyStyleText: 'short' });
});

test('trust in a project\'s settings files keeps the last eight contents and dies with a damaged record', async () => {
  const dir = await folder();
  const store = settingsTrust(dir);
  assert.deepEqual(await store.settingsTrustReader('p')(), {});
  const later = store.settingsTrustReader('p');
  for (let i = 0; i < 10; i++) await store.trustSettings('p', [['a.json', `h${i}`], ['b.json', 'same']]);
  await store.trustSettings('p', [['a.json', 'h5']]);
  assert.deepEqual(await later(), { 'a.json': ['h2', 'h3', 'h4', 'h6', 'h7', 'h8', 'h9', 'h5'], 'b.json': ['same'] });
  assert.deepEqual(await store.settingsTrustReader('other')(), {});
  assert.deepEqual(await store.settingsTrustReader('constructor')(), {}, 'no name of the language is a project');
  const file = path.join(dir, 'faber-trust/settings-trust.json');
  await writeFile(file, '{"p":{"a.json":"h1"}}');
  assert.deepEqual(await store.settingsTrustReader('p')(), {});
  await assert.rejects(store.trustSettings('p', [['a.json', 'h1']]), { key: 'error.store.corrupt' });
  assert.equal(await readFile(file, 'utf8'), '{"p":{"a.json":"h1"}}');
});

test('two acts of trust at once are both kept, and a failed write says so', async () => {
  const dir = await folder();
  const store = settingsTrust(dir);
  await Promise.all([store.trustSettings('p', [['a', '1']]), store.trustSettings('q', [['a', '2']]), store.trustSettings('p', [['__proto__', '3']])]);
  assert.deepEqual(Object.entries(await store.settingsTrustReader('p')()), [['__proto__', ['3']], ['a', ['1']]]);
  assert.deepEqual(await store.settingsTrustReader('q')(), { a: ['2'] });
  await assert.rejects(settingsTrust(dir, failingDisk(1)).trustSettings('p', [['a', '9']]), { key: 'error.store.full' });
  assert.deepEqual((await store.settingsTrustReader('p')()).a, ['1']);
});
