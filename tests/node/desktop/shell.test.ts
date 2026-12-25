import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { regArgs } from '../../../src/desktop/autostart.ts';
import { chimeWav } from '../../../src/desktop/chime.ts';
import { draftsOf, oldProfiles, snapshot } from '../../../src/desktop/old-profile.ts';
import { language, message, oneAtATime, type Words, words } from '../../../src/desktop/refusal.ts';
import { AUTOSTART_FLAG, createsWindow, fakeAutostart, saveAutostart, shownAutostart } from '../../../src/host/autostart.ts';
import { awakePolicy, keepInStep } from '../../../src/host/awake.ts';
import { ENGLISH } from '../../../src/host/tray/decide.ts';
import { loadTexts, saveTexts } from '../../../src/host/tray/texts.ts';

const LANGUAGES = ['en', 'pt-BR', 'es', 'fr', 'de'];
const root = mkdtempSync(path.join(tmpdir(), 'faber-desktop-'));
after(() => rmSync(root, { recursive: true, force: true }));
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

test('the Run list value is the one Faber 2.0 writes, of this user alone', () => {
  assert.deepEqual(regArgs.add('F:\\A b\\Faber.exe'), [
    'add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'Faber', '/t', 'REG_SZ', '/d', '"F:\\A b\\Faber.exe" --autostart', '/f',
  ]);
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

test('the words the screen sent last are there after a restart', () => {
  const data = folder('texts');
  assert.deepEqual(loadTexts(data), ENGLISH);
  const sent = { ...ENGLISH, open: 'Abrir o Faber' };
  saveTexts(data, sent);
  assert.deepEqual(loadTexts(data), sent);
  assert.deepEqual(readdirSync(data), ['shell-texts.json'], 'nothing half written stays');
  writeFileSync(path.join(data, 'shell-texts.json'), '{"open":1}');
  assert.deepEqual(loadTexts(data), ENGLISH);
});

test('the installed profile is read by the installed Faber alone', () => {
  const own = oldProfiles('F:/data', null);
  assert.ok(own.every(({ root }) => path.resolve(root).startsWith(path.resolve('F:/data'))));
  assert.equal(oldProfiles('F:/data', 'C:/Local').length, own.length + 1);
});

test('a copy of the old profile takes its storage alone, and a link refuses it', async () => {
  const from = folder('old');
  assert.equal(await snapshot({ root: from, origin: 'faber://app/' }, path.join(root, 'none')), false);
  mkdirSync(path.join(from, 'Local Storage', 'leveldb'), { recursive: true });
  mkdirSync(path.join(from, 'IndexedDB', 'faber_app_0.indexeddb.leveldb'), { recursive: true });
  mkdirSync(path.join(from, 'IndexedDB', 'https_example.com_0.indexeddb.leveldb'), { recursive: true });
  for (const name of ['LOCK', '000003.log']) writeFileSync(path.join(from, 'Local Storage', 'leveldb', name), 'x');
  writeFileSync(path.join(from, 'IndexedDB', 'faber_app_0.indexeddb.leveldb', 'a'), 'x');
  writeFileSync(path.join(from, 'Cookies'), 'secret');
  const to = path.join(root, 'copy');
  assert.equal(await snapshot({ root: from, origin: 'faber://app/' }, to), true);
  assert.deepEqual(readdirSync(to, { recursive: true }).map(String).sort(), [
    'IndexedDB', path.join('IndexedDB', 'faber_app_0.indexeddb.leveldb'), path.join('IndexedDB', 'faber_app_0.indexeddb.leveldb', 'a'),
    'Local Storage', path.join('Local Storage', 'leveldb'), path.join('Local Storage', 'leveldb', '000003.log'),
  ]);
  symlinkSync(folder('elsewhere'), path.join(from, 'Local Storage', 'linked'), 'junction');
  await assert.rejects(snapshot({ root: from, origin: 'faber://app/' }, path.join(root, 'linked')), /linked/);
  assert.equal(readFileSync(path.join(from, 'Local Storage', 'leveldb', 'LOCK'), 'utf8'), 'x', 'the old profile is untouched');
});

test('unsent words come with their attachments, and one whose attachments are gone says so', () => {
  const bytes = { __blob: 'aGk=', type: 'image/png' };
  const record = { images: [{ name: 'a.png', mediaType: 'image/png', bytes }], files: [], inlined: ['x'] };
  const kept = {
    entries: [
      ['faber.unsent.chat', 'hello'], ['faber.unsent-attachments.chat', '1'], ['faber.unsent.sent', 'old'], ['faber.unsent-attachments.gone', '1'],
      ['faber.unsent.forgot', 'x'], ['faber.unsent-attachments.forgot', 'forget'], ['faber.place', '{"p":1}'], ['other', 'x'],
    ] as [string, string][],
    records: [['chat', record]] as [string, unknown][],
  };
  assert.deepEqual(draftsOf(kept, ['sent']), {
    drafts: [{ key: 'chat', text: 'hello', attachments: { images: [{ name: 'a.png', mediaType: 'image/png', type: 'image/png', bytes: 'aGk=' }], files: [], inlined: ['x'] } }],
    place: '{"p":1}',
    incomplete: true,
    more: false,
  });
});
