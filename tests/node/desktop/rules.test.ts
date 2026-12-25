import assert from 'node:assert/strict';
import { COMMANDS } from '../../../src/contract/commands.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { publicHttps } from '../../../src/desktop/address.ts';
import { keepSpellingHere, NO_DICTIONARIES } from '../../../src/desktop/spelling.ts';
import { createLink } from '../../../src/desktop/link.ts';
import { clean, withLine } from '../../../src/desktop/update/notes.ts';
import { granted } from '../../../src/desktop/microphone.ts';
import { answerTo, builtOrTold, commitOf, dataFolder, frameColor, keptArgs, loaderHashes, navigationAllowed, openingSize, profileFolder, remakes, revealed, screenPath, screenPolicy, startupFailed } from '../../../src/desktop/rules.ts';

test('the dictionary address is set first at readiness', async () => {
  const events: string[] = [];
  const ready = Promise.resolve();
  const screen = { setSpellCheckerDictionaryDownloadURL: (url: string) => events.push(url) };
  const start = keepSpellingHere(ready, { get defaultSession() { events.push('session'); return screen; } });
  assert.equal(events.length, 0);
  await ready.then(() => events.push('window'));
  await start;
  assert.deepEqual(events, ['session', NO_DICTIONARIES, 'window']);
});

test('a later startup error leaves the refusal dialog in charge', async () => {
  const steps: string[] = [];
  await startupFailed(new Error('tray'), async () => { steps.push('stop'); }, async () => { steps.push('refuse'); }, Promise.resolve());
  assert.deepEqual(steps, []);
});

test('a failed refusal reaches the startup exit handler', async () => {
  const failed = Promise.reject(new Error('dialog'));
  await assert.rejects(startupFailed(new Error('tray'), async () => {}, async () => {}, failed), /dialog/);
});

test('a tray startup failure stops the engine before refusal', async () => {
  const steps: string[] = [];
  await startupFailed(new Error('tray'), async () => { await Promise.resolve(); steps.push('stopped'); }, async (detail) => { steps.push(detail); });
  assert.deepEqual(steps, ['stopped', 'tray']);
});

const PAGE = 'faber-visual://localhost/0123456789abcdef0123456789abcdef.html';

test('the window stays on the screen, a frame on a drawn page and a frame inside it nowhere', () => {
  for (const own of ['faber://app/', 'faber://app/index.html?checks']) assert.ok(navigationAllowed(own, 'top'), own);
  for (const address of [
    'about:blank', 'about:srcdoc', 'blob:faber://app/id', 'https://example.com/', 'file:///C:/page.html', 'data:text/html,hello',
    'javascript:alert(1)', 'http://localhost:5173/', 'faber://other/', 'faber://user@app/', PAGE, 'not a url', '',
  ]) assert.ok(!navigationAllowed(address, 'top'), address);
  assert.ok(navigationAllowed(PAGE, 'child') && navigationAllowed('about:blank', 'child'));
  for (const address of ['about:srcdoc', 'about:blank#page', 'https://example.com/', 'faber://app/', `${PAGE}?q=x`, `${PAGE}#x`, 'faber-visual://localhost/other.html', 'faber-visual://app/0123456789abcdef0123456789abcdef.html']) {
    assert.ok(!navigationAllowed(address, 'child'), address);
  }
  for (const address of [PAGE, 'about:blank', 'about:srcdoc', 'https://example.com/']) assert.ok(!navigationAllowed(address, 'nested'), address);
});

test('a file that is gone is said, instead of a file manager that shows nothing', async () => {
  const shown: string[] = [];
  const show = (file: string): void => void shown.push(file);
  await revealed(import.meta.filename, show);
  await assert.rejects(revealed(path.join(import.meta.dirname, 'not-there.txt'), show), { message: 'error.file.show' });
  assert.deepEqual(shown, [import.meta.filename]);
});

test('a file manager refusal is reported for an existing item', async () => {
  const folder = temporaryFolder('reveal');
  await revealed(folder, async () => 1);
  await assert.rejects(revealed(folder, async () => 5), { message: 'error.file.show' });
  await assert.rejects(revealed(folder, async () => { throw new Error('refused'); }), { message: 'error.file.show' });
});

test('the first window fits the work area of common laptops', () => {
  // Screen, taskbar taken off, and scale. The invisible resize borders of a centred window need 8 logical px a side.
  for (const [width, height, scale] of [[1920, 1008, 1.5], [1366, 720, 1], [2560, 1504, 2], [1920, 1128, 1.5]] as const) {
    const room = { width: width / scale, height: height / scale };
    const size = openingSize(room);
    assert.ok(size.width + 16 <= room.width && size.height + 16 <= room.height, `${width}x${height} at ${scale}`);
    assert.ok(size.width >= 720 && size.height >= 480);
  }
  assert.deepEqual(openingSize({ width: 1920, height: 1032 }), { width: 1280, height: 800 }, 'a roomy screen keeps the usual size');
});

test('a window that fails twice is told once and one that fails once just opens', async () => {
  for (const [failures, opens, told] of [[0, true, 0], [1, true, 0], [2, false, 1]] as const) {
    let [tries, waits, said] = [0, 0, 0];
    const built = await builtOrTold(
      () => { if (++tries <= failures) throw new Error('the profile is locked'); return 'window'; },
      async () => void waits++,
      () => void said++,
    );
    assert.deepEqual([built !== null, said, waits], [opens, told, Math.min(failures, 1)], `${failures} failures`);
  }
});

test('a screen that breaks at every load is not made for ever', () => {
  const ends: number[] = [];
  assert.deepEqual([0, 1000, 2000].map((at) => remakes(ends, at)), [true, true, false]);
  assert.equal(remakes(ends, 3000), true, 'the person opened it again: it counts from the start');
  const rare: number[] = [];
  assert.deepEqual([0, 50_000, 70_000, 125_000].map((at) => remakes(rare, at)), [true, true, true, true]);
});

test('the first colour is the saved look, and the default one when the look is not usable', () => {
  assert.equal(frameColor(undefined), '#08080a');
  assert.equal(frameColor({ base: 'unknown' }), '#08080a');
  assert.notEqual(frameColor({ base: 'manha' }), '#08080a');
  assert.equal(frameColor({ base: 'sala', ground: 'manha' }), frameColor({ base: 'manha' }), 'a ground replaces the surfaces');
  assert.equal(frameColor({ base: 'sala', colors: { frame: '#ABCDEF' } }), '#abcdef');
  assert.equal(frameColor({ base: 'sala', colors: { frame: 'red' } }), '#08080a');
});

test('the page runs its own loader and no other inline script', () => {
  const page = '<script>start()</script><script type="application/faber-module" src="x"></script>';
  assert.equal(loaderHashes(page).length, 1);
  assert.deepEqual(loaderHashes('<script>\r\na\rb\r\n</script>'), loaderHashes('<script>\na\nb\n</script>'), 'a page with the line ends of Windows');
  const policy = screenPolicy(page);
  assert.ok(policy.includes(`script-src 'self' ${loaderHashes(page)[0]} 'strict-dynamic'`));
  assert.ok(!/unsafe-eval|https:|\*/.test(policy) && !/script-src[^;]*unsafe-inline/.test(policy), policy);
});

test('an address names only files inside the screen folder', () => {
  const folder = path.resolve('dist');
  assert.equal(screenPath('faber://app/', folder), path.join(folder, 'index.html'));
  assert.equal(screenPath('faber://app/assets/a%20b.js?x#y', folder), path.join(folder, 'assets', 'a b.js'));
  for (const address of ['faber://app/%2e%2e%2f%2e%2e%2fpackage.json', 'faber://app/..%5c..%5cpackage.json', 'faber://app/a%00b', 'faber://app/%zz', 'faber://other/index.html', 'https://app/index.html']) {
    assert.equal(screenPath(address, folder), null, address);
  }
});

test('Faber says what it is without starting, and its data is never beside the program', () => {
  assert.equal(answerTo(['--version'], '3.0.0'), 'Faber 3.0.0');
  assert.match(answerTo(['-h'], '3.0.0') ?? '', /^Faber 3\.0\.0\nOpens the app\./);
  assert.equal(answerTo(['--autostart'], '3.0.0'), null);
  assert.equal(answerTo([], '3.0.0'), null);
  assert.equal(dataFolder({}, 'C:/config'), path.join('C:/config', 'Faber'));
  assert.equal(dataFolder({ FABER_DATA_DIR: 'F:/x' }, 'C:/config'), 'F:/x');
});

test('an installed Faber is started with its own flag and no switch of Chromium', () => {
  assert.deepEqual(keptArgs(['--autostart']), ['--autostart']);
  const foreign = ['--proxy-server=evil:1', '-ignore-certificate-errors', '/disable-web-security', '--no-sandbox', '--autostart=1', '--'];
  assert.deepEqual(keptArgs([...foreign, '--autostart']), ['--autostart']);
});

test('the commit is the one the package was built from', () => {
  const folder = temporaryFolder('commit');
  assert.equal(commitOf(folder, undefined), 'unknown');
  writeFileSync(path.join(folder, 'package.json'), '{"name":"faber"}');
  assert.equal(commitOf(folder, 'abc'), 'abc', 'a run from source');
  writeFileSync(path.join(folder, 'package.json'), '{"commit":"0123abc"}');
  assert.equal(commitOf(folder, 'other'), '0123abc');
});

test("the window's profile is what the uninstaller's box clears, and only that", () => {
  const local = 'C:\\Users\\ana\\AppData\\Local';
  const [profile, hidden] = [profileFolder({}, local), profileFolder({ FABER_HIDDEN: '1' }, local)];
  // The folder as the installer writes it, with the id a real build gives it.
  const id = /BUNDLEID: real \? '([^']+)'/.exec(readFileSync('scripts/dist.mjs', 'utf8'))?.[1] ?? '?';
  const script = readFileSync('installer/windows/faber.nsi', 'utf8');
  const [, cleared = ''] = /\$\{If\} \$DeleteData = 1\r?\n\s*\$\{AndIf\} \$Update <> 1\r?\n([\s\S]*?)\$\{EndIf\}/.exec(script) ?? [];
  const folders = [...cleared.matchAll(/Push "([^"]+)"\r?\n\s*Call un\.RemoveTree/g)].map(([, folder = '']) => folder.replace('$LOCALAPPDATA', local).replace('${BUNDLEID}', id));
  assert.ok(folders.includes(path.win32.dirname(profile)), `${profile} is not in ${folders.join(', ')}`);
  assert.equal(path.dirname(hidden), path.dirname(profile));
  assert.notEqual(hidden, profile, "a hidden run never opens the person's profile");
  // Unticked, nothing of it goes: no other line of the script names the folder.
  assert.equal(script.split('LOCALAPPDATA\\${BUNDLEID}').length, 2);
  assert.notEqual(path.basename(profile), 'EBWebView', 'Faber 2.0 reads that as its own');
  assert.equal(path.dirname(profileFolder({ FABER_DATA_DIR: 'F:/x', FABER_HIDDEN: '1' }, local)), path.normalize('F:/x'));
});

test('only the microphone and the clipboard, and only for the screen', () => {
  const screen = 'faber://app/index.html';
  assert.ok(granted({ permission: 'media', media: ['audio'] }, screen));
  assert.ok(granted({ permission: 'clipboard-read', media: [] }, screen));
  for (const media of [['video'], ['audio', 'video'], []]) assert.ok(!granted({ permission: 'media', media }, screen), `${media}`);
  for (const permission of ['geolocation', 'notifications', 'midi', 'display-capture', 'fullscreen', 'openExternal', 'hid']) assert.ok(!granted({ permission, media: [] }, screen), permission);
  for (const page of ['https://example.com/', 'http://localhost:3000/', PAGE, 'about:blank', 'blob:faber://app/id', 'data:text/html,hello', '', 'not a url', 'faber://app.evil.test/']) {
    assert.ok(!granted({ permission: 'media', media: ['audio'] }, page), page);
    assert.ok(!granted({ permission: 'clipboard-read', media: [] }, page), page);
  }
});

test('a drawn page reaches public hosts and nothing of this computer or its network', () => {
  for (const address of [
    'http://example.com/', 'https://localhost/', 'https://a.localhost./', 'https://router/', 'https://router.:443/', 'https://printer.home/', 'https://127.9.0.1/',
    'https://2130706433/', 'https://0x7f000001/', 'https://10.12.0.1/', 'https://172.16.0.1/', 'https://172.31.255.255/', 'https://192.168.0.1/', 'https://169.254.0.1/',
    'https://100.64.0.1/', 'https://100.127.255.255/', 'https://240.0.0.1/', 'https://255.255.255.254/', 'https://[::1]/', 'https://[::]/', 'https://[fd00::1]/',
    'https://[fe80::1]/', 'https://[fec0::1]/', 'https://[64:ff9b::7f00:1]/', 'https://[::7f00:1]/', 'https://[::ffff:127.0.0.1]/', 'https://[::ffff:10.0.0.1]/',
    'https://[::ffff:192.168.0.1]/', 'https://user:pass@example.com/', 'https://ipc.localhost/', 'https://tauri.localhost/', 'ws://example.com/', 'nonsense',
  ]) assert.ok(!publicHttps(address), address);
  for (const address of [
    'https://example.com/', 'https://localhost.example.com/', 'https://127.example.com/', 'https://8.8.8.8/', 'https://172.32.0.1/', 'https://100.63.255.255/',
    'https://100.128.0.1/', 'https://[2606:4700:4700::1111]/', 'https://[::ffff:8.8.8.8]/',
  ]) assert.ok(publicHttps(address), address);
});

test('a log keeps its newest whole lines and never an address or a path of the person', () => {
  assert.equal(clean('cannot open C:\\Users\\ana\\x.db (https://host/a?t=1) now\n'), 'cannot open <path> <url> now');
  assert.equal(clean('x'.repeat(500)).length, 200);
  let log = '';
  for (let i = 0; i < 3000; i++) log = withLine(log, `${i} é shown`);
  assert.ok(Buffer.byteLength(log) <= 32 * 1024 && log.endsWith('2999 é shown\n'));
  assert.match(log, /^\d+ é shown\n/, 'it starts at a whole line');
});

test('two ends ask each other, and an end that is gone fails what waited', async () => {
  type Any = Record<string, { args: never; answer: unknown }>;
  const make = () => {
    const [left, right] = [
      createLink<Any>((frame) => queueMicrotask(() => right.heard(structuredClone(frame))), { twice: ({ n }: { n: number }) => n * 2 }),
      createLink<Any>((frame) => queueMicrotask(() => left.heard(structuredClone(frame))), {
        refuse: () => { throw { key: 'error.x', detail: 'why' }; },
        broken: async () => { throw new Error('error.y'); },
        never: () => new Promise(() => {}),
      }),
    ] as const;
    return [left, right];
  };
  const [left, right] = make();
  assert.equal(await right!.call('twice', { n: 4 } as never), 8);
  await assert.rejects(left!.call('refuse', null as never), { key: 'error.x', detail: 'why' });
  await assert.rejects(left!.call('broken', null as never), { message: 'error.y' });
  await assert.rejects(left!.call('toString', null as never), { message: 'error.host.badRequest' }, 'an inherited name is no handler');
  const waiting = left!.call('never', null as never);
  left!.closed('error.host.stopped');
  await assert.rejects(waiting, { message: 'error.host.stopped' });
  await assert.rejects(left!.call('never', null as never), { message: 'error.host.stopped' });
  assert.equal(left!.heard('noise'), false);
});

test('every command of today\'s window answered is the window\'s or the engine\'s browser rules', () => {
  const list = /WINDOW_COMMANDS = new Set\(\[([\s\S]*?)\]\)/.exec(readFileSync('ui/shell.ts', 'utf8'))?.[1] ?? '';
  const names = [...list.matchAll(/'([a-z_]+)'/g)].map(([, name]) => name);
  const rust = readFileSync('src-tauri/src/main.rs', 'utf8');
  const own = /tauri::generate_handler!\[([\s\S]*?)\];/.exec(rust)?.[1] ?? '';
  const today = [...own.replace(/#\[[^\n]*\n/g, '').matchAll(/\b([a-z_]+)\b/g)].map(([, name]) => name).filter((name) => !name?.startsWith('first_user_'));
  // Faber's browser is ruled by the engine now, so its commands go over the engine's port with the rest.
  const browser = Object.entries(COMMANDS).filter(([, spec]) => spec.module === 'browser' && spec.kind === 'window').map(([name]) => name);
  assert.deepEqual([...names, ...browser, 'test_site_probe', 'test_site_refuse_once', 'test_app_control'].sort(), today.sort());
});
