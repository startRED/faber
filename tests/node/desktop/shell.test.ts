import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { regArgs, startsAnother, windowsAutostart } from '../../../src/desktop/autostart.ts';
import { chimeWav } from '../../../src/desktop/chime.ts';
import { language, message, oneAtATime, STOPPED, type Words, words } from '../../../src/desktop/refusal.ts';
import { askedAhead, AUTOSTART_FLAG, createsWindow, fakeAutostart, saveAutostart, shownAutostart } from '../../../src/host/autostart.ts';
import { awakePolicy, keepInStep } from '../../../src/host/awake.ts';
import { ENGLISH } from '../../../src/host/tray/decide.ts';
import { realDisk } from '../../../src/lib/files.ts';
import { loadTexts, saveTexts } from '../../../src/host/tray/texts.ts';
import { temporaryFolder } from '../temp.ts';

const LANGUAGES = ['en', 'pt-BR', 'es', 'fr', 'de'];
const root = temporaryFolder('desktop');
const folder = (name: string) => (mkdirSync(path.join(root, name), { recursive: true }), path.join(root, name));

test('a refused start says the folder and what to do in every language', () => {
  const data = 'C:\\Users\\ana\\AppData\\Roaming\\Faber';
  const cases: [string | null, string][] = [
    ['link', data], ['leftover', `${data}-chat-work`], ['missing', `${data}-chat-work`], ['copied', `${data}-chat-work`],
    ['damaged', `${data}\\chat-workspace.json`], [null, data],
  ];
  const seen = new Set<string>();
  for (const name of LANGUAGES) {
    const said = words(name);
    for (const [why, at] of cases) {
      const text = message(said, { why, path: why === null ? null : at, detail: "the system's own words" }, data);
      assert.ok(text.startsWith(said.start ?? '?') && text.includes(at), `${name} ${why}: ${text}`);
      assert.ok(!/[{}]/.test(text), `${name} ${why} left a hole: ${text}`);
      assert.equal(text.includes("the system's own words"), why === null, `${name} ${why}`);
      assert.ok(!seen.has(text), `${name} ${why} repeats another text`);
      seen.add(text);
    }
    assert.ok(said.open && said.close && said.open !== said.close);
  }
  // The app says "du" to the person, never the formal "Sie".
  assert.ok(!Object.values(words('de')).some((said) => /(?<!\p{L})(Sie|Ihnen|Ihr|Ihre)(?!\p{L})/u.test(said)), 'formal German');
  assert.equal(new Set(LANGUAGES.map((name) => words(name).window)).size, 5);
});

test('an engine that broke is not told as a Faber that never opened, and its button is in every language', () => {
  for (const name of LANGUAGES) {
    const said = words(name);
    const text = message(said, { why: STOPPED, path: null, detail: 'engine 0xC0000005' }, 'C:\\data');
    assert.ok(!text.includes(said.start ?? '?') && text.includes('engine 0xC0000005') && !/[{}]/.test(text), `${name}: ${text}`);
  }
  for (const word of ['stopped', 'again']) assert.equal(new Set(LANGUAGES.map((name) => words(name)[word]).filter(Boolean)).size, 5, word);
});

test('the message speaks the language of Settings, then the system one, then English', () => {
  const data = folder('language');
  assert.equal(language(data, 'fr-CA'), 'fr-CA');
  writeFileSync(path.join(data, 'settings.json'), '{"language":"de"}');
  assert.equal(language(data, 'fr-CA'), 'de');
  for (const broken of ['damaged', 'null', '{"language":""}', '{"language":4}']) {
    writeFileSync(path.join(data, 'settings.json'), broken);
    assert.equal(language(data, 'fr-CA'), 'fr-CA', broken);
  }
  for (const [asked, close] of [['pt-PT', 'Fechar'], ['pt_BR.UTF-8', 'Fechar'], ['fr-CA', 'Fermer'], ['ja-JP', 'Close'], ['', 'Close']] as const) {
    assert.equal((words(asked) as Words).close, close, asked);
  }
});

test('clicking again while the window message is up shows no second one', async () => {
  const show = oneAtATime();
  let close = () => {};
  let shown = 0;
  show(() => (shown++, new Promise<void>((resolve) => (close = resolve))));
  show(async () => void shown++);
  assert.equal(shown, 1);
  close();
  await new Promise(setImmediate);
  show(async () => void shown++);
  assert.equal(shown, 2, 'a later failure is told again');
});

test('a start at login makes no window', () => {
  assert.ok(!createsWindow(['faber.exe', AUTOSTART_FLAG]) && createsWindow(['faber.exe', '--other']) && createsWindow([]));
});

test('the switch shows the registration, and the setting only when that cannot be read', async () => {
  const unread = { ...fakeAutostart(), registered: () => Promise.reject(new Error('access denied')) };
  assert.equal(await shownAutostart(fakeAutostart(false), true), false, 'removed outside Faber');
  assert.equal(await shownAutostart(fakeAutostart(true), false), true);
  assert.equal(await shownAutostart(unread, true), true);
  assert.equal(await shownAutostart(unread, false), false);
});

test('the registration and the settings change together or not at all', async (t) => {
  t.mock.method(console, 'error', () => {});
  const refused = { registered: async () => false, set: () => Promise.reject(new Error('access denied')) };
  for (const on of [false, true]) {
    let saved = false;
    await assert.rejects(saveAutostart(refused, on, () => void (saved = true)), { message: 'error.settings.autostartFailed' });
    assert.equal(saved, false);
    const keeper = fakeAutostart(!on);
    await assert.rejects(saveAutostart(keeper, on, () => Promise.reject(new Error('error.settings.saveFailed'))), { message: 'error.settings.saveFailed' });
    assert.equal(await keeper.registered(), !on, 'put back');
    assert.equal(await saveAutostart(keeper, on, () => 'saved'), 'saved');
    assert.equal(await keeper.registered(), on);
  }
  assert.equal(await saveAutostart(refused, undefined, () => 'other setting'), 'other setting');
});

test('the screen of a new window is answered with what was asked of Windows ahead, once', async () => {
  let [asked, now, on] = [0, 0, true];
  const keeper = askedAhead({ registered: async () => (asked++, on), set: async (to) => void (on = to) }, () => now);
  keeper.ahead();
  assert.deepEqual([await keeper.registered(), await keeper.registered(), await keeper.registered(), asked], [true, true, true, 1]);
  await keeper.set(false);
  assert.deepEqual([await keeper.registered(), asked], [false, 2], 'a change is read back');
  keeper.ahead();
  on = true;
  now = 60_000;
  assert.deepEqual([await keeper.registered(), asked], [true, 4], 'later the system is asked again');
});

test('settings ask Windows again as soon as the screen is ready', async () => {
  const system = fakeAutostart(true);
  const keeper = askedAhead(system, () => 0);
  keeper.ahead();
  assert.equal(await keeper.registered(), true);
  keeper.ready();
  await system.set(false);
  assert.equal(await shownAutostart(keeper, true), false);
});

test('an existing Run value cannot mask a refused write', async () => {
  const keeper = windowsAutostart('Faber', async (args) => args[0] === 'add' ? 1 : 0);
  await assert.rejects(keeper.set(true));
});

test('an unreadable Run list cannot confirm removal at sign-in', async (t) => {
  t.mock.method(console, 'error', () => {});
  const absent = windowsAutostart('Faber', async (args) => args.includes('/v') ? 1 : 0);
  assert.equal(await absent.registered(), false);
  const missingKey = windowsAutostart('Faber', async (args) => args.includes('/k') ? 0 : 1);
  assert.equal(await missingKey.registered(), false);
  const locked = windowsAutostart('Faber', async (args, heard) => {
    if (!args.includes('/k')) return 1;
    heard?.('HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n');
    return 0;
  });
  await assert.rejects(locked.registered());
  const denied = windowsAutostart('Faber', async () => 1);
  assert.equal(await shownAutostart(denied, true), true);
  await assert.rejects(saveAutostart(denied, false, () => assert.fail('saved')), { message: 'error.settings.autostartFailed' });
});

test('the Run list value is the one Faber 2.0 writes, of this user alone', () => {
  assert.deepEqual(regArgs.add('F:\\A b\\Faber.exe'), [
    'add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'Faber', '/t', 'REG_SZ', '/d', '"F:\\A b\\Faber.exe" --autostart', '/f',
  ]);
  const said = (value: string) => `\r\nHKEY_CURRENT_USER\\Software\r\n    Faber    REG_SZ    ${value}\r\n\r\n`;
  const own = 'F:\\A b\\faber.exe';
  assert.ok(startsAnother(said('"C:\\Old\\Faber\\faber.exe" --autostart'), own));
  for (const kept of ['"f:\\a b\\FABER.exe" --autostart', '"C:\\tools\\other.exe" --autostart', 'nothing']) assert.ok(!startsAnother(said(kept), own), kept);
  for (const args of [regArgs.read, regArgs.remove]) assert.ok(args.includes('Faber') && args[1]?.startsWith('HKCU\\'));
});

test('the PC stays awake while a run goes on and the setting is on, never after the end', () => {
  const policy = awakePolicy(true);
  assert.ok(!policy.wanted());
  policy.syncRuns(['turn-1', 'turn-2']);
  assert.ok(policy.wanted());
  policy.syncRuns(['turn-2']);
  assert.ok(policy.wanted(), 'turn-2 still goes on');
  policy.setEnabled(false);
  assert.ok(!policy.wanted());
  policy.setEnabled(true);
  assert.ok(policy.wanted());
  policy.syncRuns([]);
  assert.ok(!policy.wanted(), 'a run that vanished stops counting');
  policy.syncRuns(['chat']);
  policy.shutdown();
  policy.syncRuns(['project']);
  policy.setEnabled(false);
  policy.setEnabled(true);
  assert.ok(!policy.wanted(), 'late events cannot bring it back');
});

test('the system is asked once per change, and again after it refused', (t) => {
  t.mock.method(console, 'error', () => {});
  const asked: boolean[] = [];
  let refuse = true;
  const kept = keepInStep(awakePolicy(true), (on) => {
    asked.push(on);
    if (refuse) throw new Error('no');
  });
  kept.syncRuns(['a']);
  refuse = false;
  kept.syncRuns(['a', 'b']);
  kept.syncRuns(['b']);
  kept.shutdown();
  assert.deepEqual(asked, [true, true, false]);
});

test('the chime is a short, quiet, standard sound that starts and ends silent', () => {
  const wav = chimeWav();
  assert.deepEqual([wav.toString('latin1', 0, 4), wav.toString('latin1', 8, 16), wav.readUInt32LE(4)], ['RIFF', 'WAVEfmt ', wav.length - 8]);
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  const samples = new Int16Array(wav.buffer.slice(wav.byteOffset + 44, wav.byteOffset + wav.length));
  assert.equal(samples.length, 11_520, '480 ms at 24 kHz');
  assert.equal(samples[0], 0);
  assert.ok(Math.abs(samples.at(-1) ?? 99) < 50);
  const peak = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  assert.ok(peak > 3000 && peak < 14_000, `${peak}`);
});

test('tray words survive a busy replacement', { skip: process.platform !== 'win32' }, async (t) => {
  const data = folder('busy-texts');
  const rename = t.mock.method(realDisk, 'rename');
  rename.mock.mockImplementationOnce(async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
  const sent = { ...ENGLISH, open: 'Abrir' };
  await saveTexts(data, sent);
  assert.equal(rename.mock.callCount(), 2);
  assert.deepEqual(loadTexts(data), sent);
});

test('the words the screen sent last are there after a restart', async () => {
  const data = folder('texts');
  assert.deepEqual(loadTexts(data), ENGLISH);
  const sent = { ...ENGLISH, open: 'Abrir o Faber' };
  await saveTexts(data, sent);
  assert.deepEqual(loadTexts(data), sent);
  assert.deepEqual(readdirSync(data), ['shell-texts.json'], 'nothing half written stays');
  writeFileSync(path.join(data, 'shell-texts.json'), '{"open":1}');
  assert.deepEqual(loadTexts(data), ENGLISH);
});
