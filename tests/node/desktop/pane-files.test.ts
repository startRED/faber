// The files the pane reads outside a view: extension folders and the person's Firefox (made-up profiles only).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { added, builtIn, idOfKey, MAX_EXTENSIONS, readManifest, removed, Settle, signInsAllowed, stamp, toggled } from '../../../src/host/pane/extensions.ts';
import { absolute, cookies, displayName, finish, group, kindOf, markLastUsed, onADrive, type Profile, profilesIn, sites, staysLocal, sweepLeftCopies } from '../../../src/host/pane/firefox.ts';
import { temporaryFolder } from '../temp.ts';

const root = temporaryFolder('pane');
let made = 0;
const fresh = (): string => {
  const folder = path.join(root, `f${made++}`);
  mkdirSync(folder);
  return folder;
};
const windows = { skip: process.platform !== 'win32' };

const extension = (manifest: string | null): string => {
  const folder = fresh();
  if (manifest !== null) writeFileSync(path.join(folder, 'manifest.json'), manifest);
  return folder;
};
const refused = (folder: string, key: string) => assert.rejects(readManifest(folder), { key }, `${folder} ${key}`);

test('an extension folder needs a manifest v2 or v3 with a name and version', async () => {
  await refused(extension(null), 'error.extension.noManifest');
  await refused(extension('{ not json'), 'error.extension.badManifest');
  await refused(extension('{"manifest_version": 1, "name": "Old", "version": "1"}'), 'error.extension.badManifest');
  await refused(extension('{"manifest_version": 3, "version": "1"}'), 'error.extension.badManifest');
  assert.deepEqual(await readManifest(extension('\ufeff{"manifest_version": 3, "name": " Tab Tidy ", "version": "0.3"}')), { name: 'Tab Tidy', version: '0.3', missing: [] });
  const v2 = extension('{"manifest_version": 2, "name": "__MSG_appName__", "version": "2.1.0"}');
  assert.deepEqual(await readManifest(v2), { name: path.basename(v2), version: '2.1.0', missing: [] });
});

test('what an extension asks for and this browser has not is named once, and the rest is not', async () => {
  const asks = { manifest_version: 3, name: 'A', version: '1', permissions: ['tabs', 'cookies', 'contextMenus', 'storage', 7], optional_permissions: ['cookies', 'history'], commands: {} };
  assert.deepEqual((await readManifest(extension(JSON.stringify(asks)))).missing, ['cookies', 'contextMenus', 'history', 'commands']);
  assert.deepEqual((await readManifest(extension(JSON.stringify({ ...asks, permissions: 'cookies', optional_permissions: null, commands: undefined })))).missing, []);
});

test('a folder with dot dot, a relative path, a share, a device or a manifest that is a folder is refused', async () => {
  const ok = extension('{"manifest_version": 3, "name": "A", "version": "1"}');
  const inner = path.join(ok, 'inner');
  mkdirSync(path.join(inner, 'manifest.json'), { recursive: true });
  for (const bad of [`${inner}${path.sep}..`, 'relative/ext', path.join(ok, 'manifest.json'), '\\\\server\\share\\ext', '\\\\?\\UNC\\server\\share\\ext', '//server/share/ext', '\\\\.\\C:\\ext', '\\\\?\\C:\\ext']) {
    await refused(bad, 'error.extension.folder');
  }
  await refused(inner, 'error.extension.noManifest');
});

test('the kept list adds once, toggles, removes and stops at its limit', () => {
  let list = toggled(added([], 'C:\\ext\\a'), 'C:\\EXT\\A', false)!;
  assert.deepEqual(list, [{ folder: 'C:\\ext\\a', enabled: false }]);
  list = added(list, 'c:\\ext\\a');
  assert.deepEqual(list, [{ folder: 'C:\\ext\\a', enabled: true }], 'the same folder again turns it on');
  assert.equal(toggled(list, 'C:\\ext\\b', true), null);
  assert.equal(removed(list, 'C:\\ext\\b'), null);
  assert.deepEqual(removed(list, 'C:\\ext\\a'), []);
  const full = Array.from({ length: MAX_EXTENSIONS }, (_, i) => ({ folder: `C:\\ext\\${i}`, enabled: true }));
  assert.throws(() => added(full, 'C:\\ext\\new'), { key: 'error.extension.tooMany' });
  assert.equal(added(full, 'C:\\ext\\3').length, MAX_EXTENSIONS);
});

test('a change reloads once after the folder stays quiet', () => {
  const settle = new Settle();
  const looks: [string, number, boolean][] = [['1', 0, false], ['1', 700, false], ['2', 1_400, false], ['3', 1_500, false], ['3', 1_800, false], ['3', 1_900, true], ['3', 2_600, false], ['4', 3_000, false], ['3', 3_100, false], ['3', 9_000, false]];
  for (const [seen, at, reload] of looks) assert.equal(settle.step(seen, at), reload, `${seen} at ${at}`);
});

test('sign-ins never go in while developer mode or its pane is on', () => {
  signInsAllowed(false, false);
  assert.throws(() => signInsAllowed(true, false), { key: 'error.cookies.devMode' });
  assert.throws(() => signInsAllowed(false, true), { key: 'error.cookies.devMode' });
});

test('a folder that takes the id of a part of the browser is refused', async () => {
  // The public key of the browser's own PDF viewer, which fixes its id.
  const key = 'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDN6hM0rsDYGbzQPQfOygqlRtQgKUXMfnSjhIBL7LnReAVBEd7ZmKtyN2qmSasMl4HZpMhVe2rPWVVwBDl6iyNE/Kok6E6v6V3vCLGsOpQAuuNVye/3QxzIldzG/jQAdWZiyXReRVapOhZtLjGfywCvlWq7Sl/e3sbc0vWybSDI2QIDAQAB';
  assert.ok(builtIn(idOfKey(key) ?? ''));
  const manifest = (own: string) => extension(JSON.stringify({ manifest_version: 3, name: 'A', version: '1', key: own }));
  for (const taken of [key, `-----BEGIN PUBLIC KEY-----\n${key.slice(0, 64)}\n${key.slice(64)}\n-----END PUBLIC KEY-----`, `-----BEGIN PUBLIC KEY-----${key}-----END PUBLIC KEY-----`]) {
    await refused(manifest(taken), 'error.extension.builtIn');
  }
  assert.ok(await readManifest(manifest('bXkgb3duIGtleQ==')), 'a key of its own is fine');
  await refused(manifest('no base64!'), 'error.extension.badManifest');
});

test('a saved file changes the stamp, a cache folder does not, and folders count against the walk limit', async () => {
  const folder = extension('{}');
  const first = await stamp(folder);
  mkdirSync(path.join(folder, 'node_modules'));
  writeFileSync(path.join(folder, 'node_modules', 'x.js'), '1');
  assert.equal(await stamp(folder), first);
  writeFileSync(path.join(folder, 'background.js'), 'console.log(1)');
  assert.notEqual(await stamp(folder), first);
  const deep = extension('{}');
  const last = path.join(deep, 'd0', 'd1', 'd2', 'd3', 'd4');
  mkdirSync(last, { recursive: true });
  const short = await stamp(deep, 3);
  const whole = await stamp(deep, 100);
  writeFileSync(path.join(last, 'x.js'), '1');
  assert.equal(await stamp(deep, 3), short, 'past three entries the walk stops');
  assert.notEqual(await stamp(deep, 100), whole);
});

const profileFolder = (at: string, relative: string, seconds = 100): string => {
  const folder = path.join(at, relative);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'cookies.sqlite'), 'x');
  utimesSync(path.join(folder, 'cookies.sqlite'), seconds, seconds);
  return folder;
};
const ini = (at: string, text: string) => writeFileSync(path.join(at, 'profiles.ini'), text);
const ids = (list: readonly Profile[]) => list.map((p) => p.id);

test("a profiles.ini with a mark and Windows line ends names its profiles and the install's default", async () => {
  const at = fresh();
  profileFolder(at, 'Profiles/abc.default-release');
  profileFolder(at, 'Profiles/xyz.work');
  ini(at, '\ufeff; a comment\r\n# another\r\n[Install4F96D1932A9F858E]\r\nDefault=Profiles/xyz.work\r\nLocked=1\r\n\r\n'
    + '[Profile1]\r\nName = work\r\nIsRelative=1\r\nPath=Profiles/xyz.work\r\n\r\n'
    + '[Profile0]\r\nName=default-release\r\nIsRelative=1\r\nPath=Profiles/abc.default-release\r\nDefault=1\r\n\r\n'
    + '[BackgroundTasksProfiles]\r\nMozillaBackgroundTask-308046B0AF4A39CB=bg.default\r\n\r\n[General]\r\nVersion=2\r\n');
  const list = await profilesIn(at, 'firefox');
  assert.deepEqual(list.map((p) => [p.id, p.name, p.candidate, p.lastUsed]), [['firefox/xyz.work', 'work', true, false], ['firefox/abc.default-release', 'default', false, false]]);
  ini(at, '[Profile0]\nName=one\nIsRelative=1\nPath=Profiles/abc.default-release\n[Profile1]\nName=two\nIsRelative=1\nPath=Profiles/xyz.work\nDefault=1\n');
  assert.deepEqual((await profilesIn(at, 'store')).map((p) => p.candidate), [false, true], 'without an install, the one marked default');
});

test("the last used profile is the install's default written most recently across both roots", async () => {
  const [a, b] = [fresh(), fresh()];
  profileFolder(a, 'old.default', 900);
  const newer = profileFolder(a, 'new.default-release', 100);
  profileFolder(b, 'other', 500);
  ini(a, '[Profile0]\nName=old\nPath=old.default\n[Profile1]\nName=new\nPath=new.default-release\n[Install1]\nDefault=new.default-release\n');
  ini(b, '[Profile0]\nName=other\nPath=other\nDefault=1\n');
  const used = async () => {
    const all = [...(await profilesIn(a, 'firefox')), ...(await profilesIn(b, 'store'))];
    markLastUsed(all);
    return ids(all.filter((p) => p.lastUsed));
  };
  assert.deepEqual(await used(), ['store/other']);
  // Its `-wal` file counts too, where Firefox's newest writes wait.
  writeFileSync(path.join(newer, 'cookies.sqlite-wal'), 'x');
  utimesSync(path.join(newer, 'cookies.sqlite-wal'), 1_000, 1_000);
  assert.deepEqual(await used(), ['firefox/new.default-release']);
});

test("a profile path that climbs out of Firefox's folder, or is a share or a device, is never read", windows, async () => {
  const parent = fresh();
  const at = path.join(parent, 'Firefox');
  profileFolder(parent, 'elsewhere');
  profileFolder(at, 'Profiles/fine');
  ini(at, ['../elsewhere', 'Profiles/../../elsewhere', '..\\elsewhere', 'Profiles/x/../fine', 'C:\\Windows', 'Profiles/fine:stream'].map((p, i) => `[Profile${i}]\nName=n${i}\nIsRelative=1\nPath=${p}\n`).join(''));
  assert.deepEqual((await profilesIn(at, 'firefox')).map((p) => [p.id, p.name]), [['firefox/fine', 'n3']]);
  ini(at, ['\\\\server\\share\\p', '//server/share/p', '\\\\?\\C:\\Users\\p', '\\\\.\\C:\\p', 'C:\\..\\p', 'relative\\p', 'C:'].map((p, i) => `[Profile${i}]\nIsRelative=0\nPath=${p}\n`).join(''));
  assert.deepEqual(await profilesIn(at, 'firefox'), []);
  assert.equal(absolute('C:\\Users\\me\\.\\p\\..\\q'), 'C:\\Users\\me\\q');
  assert.equal(absolute('d:/x'), 'D:\\x');
});

test("a link is followed only to this computer's own drive", windows, async () => {
  assert.ok(onADrive('D:\\Firefox\\x') && onADrive('\\\\?\\D:\\Firefox'));
  for (const far of ['\\\\server\\share\\x', '\\\\?\\UNC\\server\\share', '\\\\.\\pipe\\x', 'Firefox']) assert.ok(!onADrive(far), far);
  const at = fresh();
  const real = profileFolder(at, 'real');
  symlinkSync(real, path.join(at, 'link'), 'junction');
  assert.ok(await staysLocal(path.join(real, 'cookies.sqlite')));
  assert.ok(await staysLocal(path.join(at, 'link', 'cookies.sqlite')), "a junction to this computer's own drive is followed");
  assert.ok(!(await staysLocal(path.join(at, 'gone', 'cookies.sqlite'))), 'a step that cannot be looked at is never gone through');
  assert.ok(!(await staysLocal('relative\\cookies.sqlite')) && !(await staysLocal('\\\\server\\share\\cookies.sqlite')));
});

test('only an old copy of a cookie database is swept, never a folder with anything else in it', async (t) => {
  const at = fresh();
  const names = ['TEMP', 'TMP', 'TMPDIR'] as const;
  const before = names.map((name) => process.env[name]);
  t.after(() => names.forEach((name, i) => (before[i] === undefined ? delete process.env[name] : (process.env[name] = before[i]))));
  for (const name of names) process.env[name] = at;
  for (const [folder, file] of [['faber-firefox-aB3dE6', 'cookies.sqlite-wal'], ['faber-firefox-backup', 'bookmarks.html'], ['faber-firefox-nOw123', 'cookies.sqlite']] as const) {
    mkdirSync(path.join(at, folder));
    writeFileSync(path.join(at, folder, file), 'x');
    if (!folder.endsWith('nOw123')) utimesSync(path.join(at, folder), 1_000, 1_000);
  }
  await sweepLeftCopies();
  assert.deepEqual(['aB3dE6', 'backup', 'nOw123'].map((name) => existsSync(path.join(at, `faber-firefox-${name}`))), [false, true, true]);
});

const MAX_DB = 64 * 1024 * 1024;

test('a profile without a usable cookie database is left out', async () => {
  const at = fresh();
  profileFolder(at, 'has');
  mkdirSync(path.join(at, 'none'));
  mkdirSync(path.join(at, 'dir', 'cookies.sqlite'), { recursive: true });
  truncateSync(path.join(profileFolder(at, 'big'), 'cookies.sqlite'), MAX_DB + 1);
  truncateSync(path.join(profileFolder(at, 'exact'), 'cookies.sqlite'), MAX_DB);
  ini(at, '[Profile0]\nPath=has\n[Profile1]\nPath=none\n[Profile2]\nPath=dir\n[Profile3]\nPath=big\n[Profile4]\nPath=exact\n[Profile5]\nName=nopath\n[ProfileX]\nPath=has\n');
  assert.deepEqual(ids(await profilesIn(at, 'firefox')), ['firefox/has', 'firefox/exact']);
  assert.deepEqual(await profilesIn(path.join(at, 'missing'), 'firefox'), []);
});

test('the profiles Firefox makes by itself read as default, and other names are cut at a character', () => {
  for (const own of ['default', 'Default-Release', 'default-esr', 'default-beta', 'default-nightly', 'dev-edition-default']) assert.equal(displayName(own), 'default');
  assert.equal(displayName('  Work\u0007 laptop '), 'Work laptop');
  assert.equal(displayName('default-custom'), 'default-custom');
  assert.equal(displayName('é'.repeat(100)), 'é'.repeat(64));
});

test('hosts group into sites by their shortest domain cookie, lose www, and leave addresses out', () => {
  const found = group([['.example.com', 2], ['shop.example.com', 3], ['www.example.com', 1], ['www.solo.org', 4], ['.Deep.Sub.Site.net', 1], ['api.deep.sub.site.net', 1], ['.sub.site.net', 5]]);
  assert.deepEqual(found.map((s) => [s.name, s.cookies, s.hosts]), [
    ['example.com', 6, ['.example.com', 'shop.example.com', 'www.example.com']], ['solo.org', 4, ['www.solo.org']],
    ['sub.site.net', 7, ['.Deep.Sub.Site.net', 'api.deep.sub.site.net', '.sub.site.net']],
  ]);
  const inner = ['localhost', '.localhost', '192.168.0.1', '.10.0.0.5', 'printer.local', 'db.internal', 'app.localhost', 'bad host.com', '[::1]', 'a..b.com', 'münchen.de', 'good.example'];
  assert.deepEqual(group(inner.map((host) => [host, 1] as const)).map((s) => s.name), ['good.example']);
});

test('sites that guard money, mail or sign-ins are named by whole labels', () => {
  const kinds = {
    'itau.com.br': 'money', 'meubanco.com.br': 'money', 'bank.example': 'money', 'banque-exemple.fr': 'money', 'wise.com': 'money', 'otherwise.com': null, 'internet.com': null,
    'mail.google.com': 'email', 'google.com': 'email', 'notgoogle.com': null, 'accounts.google.com': 'signin', 'mycompany.okta.com': 'signin', 'login.microsoftonline.com': 'signin',
    'outlook.live.com': 'signin', 'bitwarden.net': 'signin', 'github.com': null,
  };
  for (const [site, kind] of Object.entries(kinds)) assert.equal(kindOf(site), kind, site);
});

const NOW = 1_800_000_000;
const LATER = NOW + 1000;
const DAYS_30 = 30 * 24 * 60 * 60;

test('a row becomes a cookie only when it is alive and a header can carry it', () => {
  const row = (more: object) => finish({ name: 'sid', value: 'abc', host: '.example.com', path: '/', expiry: NOW + 100, isSecure: 0, isHttpOnly: 0, sameSite: 1, ...more }, NOW);
  assert.deepEqual(row({}), { name: 'sid', value: 'abc', host: '.example.com', path: '/', secure: false, httpOnly: false, sameSite: 'Lax', expires: NOW + 100 });
  for (const dead of [{ expiry: NOW }, { name: '' }, { name: 'a;b' }, { value: 'a;b' }, { value: 'a\nb' }, { value: 'a\u007fb' }, { expiry: (NOW - 60) * 1000 }, { expiry: 'soon' }]) assert.equal(row(dead), null, JSON.stringify(dead));
  assert.equal(row({ value: '' })?.value, '', 'an empty value is a value');
  assert.equal(row({ path: '' })?.path, '/');
  assert.equal(row({ expiry: (NOW + 60) * 1000 })?.expires, NOW + 60, 'milliseconds are read as seconds');
  assert.equal(row({ expiry: NOW + 400 * 24 * 60 * 60 })?.expires, NOW + DAYS_30, 'nothing lasts more than thirty days');
  const same = (sameSite: number, isSecure: number) => row({ sameSite, isSecure })?.sameSite;
  assert.deepEqual([same(0, 1), same(0, 0), same(1, 0), same(2, 1), same(256, 1), same(-1, 1)], ['None', null, 'Lax', 'Strict', null, null]);
});

type Row = [host: string, name: string, value: string, path: string, expiry: number | bigint, secure: number, sameSite: number, origin?: string];
const open = (folder: string): DatabaseSync => {
  const db = new DatabaseSync(path.join(folder, 'cookies.sqlite'));
  db.exec("CREATE TABLE IF NOT EXISTS moz_cookies (id INTEGER PRIMARY KEY, originAttributes TEXT NOT NULL DEFAULT '', name TEXT, value TEXT, host TEXT, path TEXT, expiry INTEGER, isSecure INTEGER, isHttpOnly INTEGER, sameSite INTEGER)");
  return db;
};
const insert = (db: DatabaseSync, rows: Row[]) => {
  const add = db.prepare('INSERT INTO moz_cookies (host, name, value, path, expiry, isSecure, sameSite, originAttributes, isHttpOnly) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)');
  // One write to the disk, not one per row: a busy one took half a minute.
  db.exec('BEGIN');
  for (const [host, name, value, at, expiry, secure, sameSite, origin = ''] of rows) add.run(host, name, value, at, expiry, secure, sameSite, origin);
  db.exec('COMMIT');
};
const profile = (folder: string): Profile => ({ id: 'firefox/p.default', name: 'default', lastUsed: true, db: path.join(folder, 'cookies.sqlite'), candidate: true, modified: 0 });
const fixture = (rows: Row[]): Profile => {
  const folder = fresh();
  const db = open(folder);
  insert(db, rows);
  db.close();
  return profile(folder);
};

test('the sites of a database are grouped, counted and listed with the sensitive ones first', windows, async () => {
  const found = await sites(fixture([
    ['.itau.com.br', 'a', '1', '/', LATER, 1, 1], ['.itau.com.br', 'b', '2', '/', LATER, 1, 1], ['meubanco.com.br', 'a', '1', '/', LATER * 1000, 1, 1],
    ['mail.google.com', 'a', '1', '/', LATER, 1, 0], ['accounts.google.com', 'a', '1', '/', LATER, 1, 0], ['www.example.com', 'a', '1', '/', LATER, 0, 0],
    ['.example.com', 'a', '1', '/', LATER, 0, 0], ['shop.example.com', 'a', '1', '/', LATER, 0, 0], ['shop.example.com', 'b', '1', '/x', LATER, 0, 0],
    ['localhost', 'a', '1', '/', LATER, 0, 0], ['192.168.1.1', 'a', '1', '/', LATER, 0, 0], ['gone.example.org', 'a', '1', '/', NOW - 5, 0, 0],
    ['gone-ms.example.org', 'a', '1', '/', (NOW - 5) * 1000, 0, 0], ['plain.dev', 'a', '1', '/', LATER, 0, 0],
    ['work.example.net', 'a', '1', '/', LATER, 0, 0, '^userContextId=2'], ['part.example.net', 'a', '1', '/', LATER, 0, 0, '^partitionKey=%28https%2Cexample.com%29'],
  ]), NOW);
  assert.deepEqual(found.map((s) => [s.name, s.cookies, s.kind]), [
    ['accounts.google.com', 1, 'signin'], ['mail.google.com', 1, 'email'], ['itau.com.br', 2, 'money'], ['meubanco.com.br', 1, 'money'], ['example.com', 4, null], ['plain.dev', 1, null],
  ]);
});

test('the cookies of the asked hosts come back with their flags and nothing else', windows, async () => {
  const from = fixture([
    ['.example.com', 'sid', 'secret-1', '/', LATER, 1, 2], ['.example.com', 'none-insecure', 'v', '/a', LATER, 0, 0], ['.example.com', 'old', 'v', '/', NOW - 1, 0, 1],
    ['.example.com', 'ms', 'v', '', LATER * 1000, 0, 1], ['.example.com', 'far', 'v', '/', 2n ** 63n - 1n, 0, 1], ['.example.com', 'semi', 'a;b', '/', LATER, 0, 1],
    ['www.example.com', 'other', 'v', '/', LATER, 0, 1], ['.other.org', 'elsewhere', 'v', '/', LATER, 0, 1], ['.example.com', 'container', 'v', '/', LATER, 0, 1, '^userContextId=1'],
  ]);
  const got = await cookies(from, ['.example.com'], NOW);
  assert.deepEqual(got.map((c) => [c.name, c.path, c.sameSite, c.httpOnly, c.expires]).sort(), [
    ['far', '/', 'Lax', true, NOW + DAYS_30], ['ms', '/', 'Lax', true, LATER], ['none-insecure', '/a', null, true, LATER], ['sid', '/', 'Strict', true, LATER],
  ]);
  assert.equal((await cookies(from, ['.other.org', 'www.example.com'], NOW)).length, 2);
  assert.deepEqual([await cookies(from, [], NOW), await cookies(from, ['nothing.example'], NOW)], [[], []]);
  const many = Array.from({ length: 1200 }, (_, n) => `h${n}.example.com`);
  assert.equal((await cookies(fixture(many.map((host) => [host, 'a', 'v', '/', LATER, 0, 1])), many, NOW)).length, 1200, 'more hosts than one query holds');
});

test('a database whose newest rows wait in the wal file is read without touching the original', windows, async () => {
  const folder = fresh();
  const writer = open(folder);
  writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
  insert(writer, [['.example.com', 'sid', 'in-the-wal', '/', LATER, 0, 1], ['www.news.org', 'a', '1', '/', LATER, 0, 1]]);
  const file = path.join(folder, 'cookies.sqlite');
  assert.ok(statSync(`${file}-wal`).size > 0);
  const before = readFileSync(file);
  // The writer is still open, as Firefox is.
  assert.deepEqual((await sites(profile(folder), NOW)).map((s) => s.name), ['example.com', 'news.org']);
  assert.deepEqual((await cookies(profile(folder), ['.example.com'], NOW)).map((c) => c.value), ['in-the-wal']);
  assert.ok(readFileSync(file).equals(before));
  writer.close();
});

test('a missing, broken or oversized database answers with its own key', windows, async () => {
  const folder = fresh();
  const file = path.join(folder, 'cookies.sqlite');
  await assert.rejects(sites(profile(folder), NOW), { key: 'error.cookies.missing' });
  writeFileSync(file, 'this is not a database at all, and it never was one');
  await assert.rejects(sites(profile(folder), NOW), { key: 'error.cookies.locked' });
  await assert.rejects(cookies(profile(folder), ['.a.com'], NOW), { key: 'error.cookies.locked' });
  truncateSync(file, MAX_DB + 1);
  await assert.rejects(sites(profile(folder), NOW), { key: 'error.cookies.tooBig' });
  const walled = fixture([]);
  writeFileSync(`${walled.db}-wal`, '');
  truncateSync(`${walled.db}-wal`, MAX_DB + 1);
  await assert.rejects(sites(walled, NOW), { key: 'error.cookies.tooBig' });
});
