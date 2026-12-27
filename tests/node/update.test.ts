import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Blake2b512 } from '../../src/desktop/update/blake2b.ts';
import { checkRelease, decodePublicKey, decodeSignature, SignatureError, signedVersion } from '../../src/desktop/update/minisign.ts';
import * as notes from '../../src/desktop/update/notes.ts';
import { download, feedOf, holdUnchanged, PREVIEW_FEED, readFeed, RELEASE_KEY, releaseOf, STABLE_FEED, type Fetch } from '../../src/desktop/update/release.ts';
import * as rules from '../../src/desktop/update/rules.ts';
import { compareVersions, isUpgrade, parseVersion } from '../../src/desktop/update/version.ts';

const folder = (t: { after: (end: () => void) => void }): string => {
  const at = mkdtempSync(path.join(tmpdir(), 'faber-update-test-'));
  t.after(() => rmSync(at, { recursive: true, force: true }));
  return at;
};

// ---- versions

test('versions follow the full pre-release order and refuse what is no version', () => {
  const order = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0', '1.0.1-preview.1', '1.0.10', '2.0.0'];
  for (let i = 1; i < order.length; i++) {
    assert.equal(compareVersions(parseVersion(order[i - 1]!)!, parseVersion(order[i]!)!), -1, `${order[i - 1]} < ${order[i]}`);
  }
  for (const bad of ['', '1.0', '01.0.0', '1.0.0-', '1.0.0-01', 'latest', '1.0.0 ']) assert.equal(parseVersion(bad), null, bad);
  assert.deepEqual(parseVersion('v2.0.0'), parseVersion('2.0.0'));
});

test('a stable install takes stables, and a preview with previews off waits for the next line', () => {
  assert.ok(isUpgrade('2.0.0', '2.1.0', false));
  assert.ok(!isUpgrade('2.0.0', '2.0.0', false));
  assert.ok(!isUpgrade('2.0.1', '2.0.0', true), 'never backwards');
  assert.ok(!isUpgrade('2.0.0', '2.0.1-preview.1', false));
  assert.ok(isUpgrade('2.0.0', '2.0.1-preview.1', true));
  assert.ok(!isUpgrade('2.0.1-preview.4', '2.0.1', false), 'the weekly stable may be older code');
  assert.ok(isUpgrade('2.0.1-preview.4', '2.0.1', true));
  assert.ok(isUpgrade('2.0.1-preview.4', '2.0.2', false));
  assert.ok(!isUpgrade('2.0.0', 'nonsense', true));
});

// ---- the hash Electron's crypto lacks, against Node's own

test('BLAKE2b-512 answers what Node answers, at every block edge and however the bytes arrive', () => {
  const bytes = randomBytes(1000);
  for (const length of [0, 1, 127, 128, 129, 255, 256, 257, 1000]) {
    const part = bytes.subarray(0, length);
    const wanted = createHash('blake2b512').update(part).digest('hex');
    assert.equal(new Blake2b512().update(part).digest().toString('hex'), wanted, `${length} bytes`);
    const pieces = new Blake2b512();
    for (let i = 0; i < length; i += 37) pieces.update(part.subarray(i, i + 37));
    assert.equal(pieces.digest().toString('hex'), wanted, `${length} bytes in pieces`);
  }
});

// ---- signature: a key made for this test, in the format Tauri writes

const key = generateKeyPairSync('ed25519');
const id = randomBytes(8);
const encode = (...lines: string[]) => Buffer.from(lines.join('\n') + '\n').toString('base64');
const publicText = (pair: KeyObject, keyId = id) =>
  encode('untrusted comment: test', Buffer.concat([Buffer.from('Ed'), keyId, pair.export({ format: 'der', type: 'spki' }).subarray(12)]).toString('base64'));
const PUBLIC = publicText(key.publicKey);
const hashOf = (bytes: Buffer) => createHash('blake2b512').update(bytes).digest();

function signed(bytes: Buffer, comment: string, { kind = 'ED', keyId = id } = {}): string {
  const signature = sign(null, hashOf(bytes), key.privateKey);
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), key.privateKey);
  return encode('untrusted comment: test', Buffer.concat([Buffer.from(kind), keyId, signature]).toString('base64'),
    `trusted comment: ${comment}`, global.toString('base64'));
}

const faultOf = (run: () => unknown) => {
  try { run(); } catch (error) { return error instanceof SignatureError ? error.fault : String(error); }
  return 'accepted';
};
const check = (bytes: Buffer, signature: string, version: string, pub = PUBLIC) =>
  faultOf(() => checkRelease(hashOf(bytes), decodeSignature(signature), decodePublicKey(pub), version));

test('a release is taken only with its own bytes, key and version', () => {
  const bytes = Buffer.from('MZ the installer');
  const comment = 'timestamp:1\tfile:Faber_2.1.0_x64-setup.exe\tversion:2.1.0';
  const good = signed(bytes, comment);
  assert.equal(check(bytes, good, '2.1.0'), 'accepted');
  assert.equal(check(bytes, good, 'v2.1.0'), 'accepted');
  assert.equal(check(Buffer.from('MZ another'), good, '2.1.0'), 'signature');
  assert.equal(check(bytes, good, '9.9.9'), 'version', 'an old release offered under a new number');
  assert.equal(check(bytes, signed(bytes, 'timestamp:1\tfile:x'), '2.1.0'), 'no-version');
  assert.equal(check(bytes, good, '2.1.0', publicText(key.publicKey, randomBytes(8))), 'key');
  assert.equal(check(bytes, good, '2.1.0', publicText(generateKeyPairSync('ed25519').publicKey)), 'signature');
  assert.equal(check(bytes, signed(bytes, comment, { kind: 'Ed' }), '2.1.0'), 'algorithm');
  const edited = Buffer.from(Buffer.from(good, 'base64').toString().replace('version:2.1.0', 'version:9.9.9')).toString('base64');
  assert.equal(check(bytes, edited, '9.9.9'), 'signature', 'the comment is signed too');
  for (const bad of ['', '####', encode('one line'), PUBLIC]) assert.equal(faultOf(() => decodeSignature(bad)), 'encoding');
});

test('the signature of the public 2.0.0 reads with the key inside Faber', () => {
  // From the public latest.json of v2.0.0. The installer itself is not here, so its hash is only shown to be needed.
  const real = 'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRaXRlREpaNHA5YnBYRUlTdU1MaktDMUtMbmNBS28xeWRmSUROa2hvWC9SaVAvN1JuYTNTV3BFYWxTNUQyL09BblNVV3AxaUFySVVmOVkrU0tMd3RzNHJoTDNZVVZ2R0FjPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MDc5MDU1CWZpbGU6RmFiZXJfMi4wLjBfeDY0LXNldHVwLmV4ZQl2ZXJzaW9uOjIuMC4wClZobksrdk5UT2thQmQ3VHd5SkFWWThIZzFuS0NaSUtCNmJIaHQ0VW14dDNYekZoTWRRUyswUWdHdkp6bjh3UEV4UW54REl1RkZnb2dBRnhTbCtaZ0JRPT0K';
  const signature = decodeSignature(real);
  assert.ok(signature.id.equals(decodePublicKey(RELEASE_KEY).id));
  assert.equal(signedVersion(signature.comment), '2.0.0');
  assert.equal(faultOf(() => checkRelease(Buffer.alloc(64), signature, decodePublicKey(RELEASE_KEY), '2.0.0')), 'signature');
});

// ---- the feed and the download

const TARGET = 'windows-x86_64';
const manifest = (over = {}) => ({ version: '2.1.0', notes: '', pub_date: '', platforms: { [TARGET]: { url: 'https://example.test/setup.exe', signature: 'x' } }, ...over });

test('a manifest gives this system its file, and one without it is no update', () => {
  assert.deepEqual(releaseOf(manifest(), TARGET), { version: '2.1.0', url: 'https://example.test/setup.exe', signature: 'x' });
  assert.equal(releaseOf(manifest(), 'darwin-aarch64'), null);
  for (const bad of [null, [], 'x', manifest({ version: 'soon' }), manifest({ platforms: null }), manifest({ platforms: { [TARGET]: {} } }),
    manifest({ platforms: { [TARGET]: { url: 'http://example.test/x', signature: 'x' } } })]) {
    assert.throws(() => releaseOf(bad, TARGET));
  }
  assert.equal(feedOf(false), STABLE_FEED);
  assert.equal(feedOf(true), PREVIEW_FEED);
});

const answers = (body: string | Buffer<ArrayBuffer> | null, init?: ResponseInit): Fetch => async () => new Response(body, init);
const signal = () => AbortSignal.timeout(10_000);

test('the feed says nothing new with 204, and an error is a failed look', async () => {
  assert.equal(await readFeed(answers(null, { status: 204 }), 'https://x.test', TARGET, signal()), null);
  assert.equal((await readFeed(answers(JSON.stringify(manifest())), 'https://x.test', TARGET, signal()))?.version, '2.1.0');
  await assert.rejects(readFeed(answers('no', { status: 404 }), 'https://x.test', TARGET, signal()), /404/);
  await assert.rejects(readFeed(answers('<html>'), 'https://x.test', TARGET, signal()));
  await assert.rejects(readFeed(answers('x'.repeat(2 * 1024 * 1024)), 'https://x.test', TARGET, signal()), /too large/);
});

test('no two looks ask for the same address, so a copy GitHub kept of the last manifest is never the answer', async () => {
  const asked: string[] = [];
  const get: Fetch = (url, init) => { asked.push(url); return answers(JSON.stringify(manifest()))(url, init); };
  for (const feed of [PREVIEW_FEED, PREVIEW_FEED, STABLE_FEED]) await readFeed(get, feed, TARGET, signal());
  assert.equal(new Set(asked).size, 3);
  assert.deepEqual(asked.map((url) => url.split('?')[0]), [PREVIEW_FEED, PREVIEW_FEED, STABLE_FEED]);
});

test('a download is checked as it arrives, and again before it runs', async (t) => {
  const at = folder(t);
  const bytes = Buffer.concat([Buffer.from('MZ'), randomBytes(300_000)]);
  const release = { version: '2.1.0', url: 'https://x.test/a', signature: signed(bytes, 'version:2.1.0') };
  const file = path.join(at, 'setup.exe');
  let seen = 0;
  const get = answers(bytes, { headers: { 'content-length': String(bytes.length) } });
  const sha = await download(get, release, decodePublicKey(PUBLIC), file, signal(), (chunk, total) => { seen += chunk; assert.equal(total, bytes.length); });
  assert.equal(seen, bytes.length);
  // From the check to the start nobody can put another program in its place.
  const held = await holdUnchanged(at, path.basename(file), sha);
  const other = path.join(at, 'other');
  writeFileSync(other, 'MZ other');
  for (const swap of [() => writeFileSync(file, 'MZ other'), () => renameSync(other, file), () => renameSync(file, `${file}.old`), () => rmSync(file), () => renameSync(at, `${at}-old`)]) {
    assert.throws(swap, /EBUSY|EPERM|EACCES/);
  }
  held.close();
  writeFileSync(file, 'MZ replaced');
  await assert.rejects(holdUnchanged(at, path.basename(file), sha), /changed/);
  const page = path.join(at, 'page');
  writeFileSync(page, '<html>');
  await assert.rejects(holdUnchanged(at, 'page', createHash('sha256').update('<html>').digest('hex')), /changed/, 'not a program');
  await assert.rejects(download(answers(Buffer.from('MZ other')), release, decodePublicKey(PUBLIC), path.join(at, 'b'), signal(), () => {}), SignatureError);
  await assert.rejects(download(get, release, decodePublicKey(PUBLIC), page, signal(), () => {}), /EEXIST/, 'nothing already there is written over');
});

// ---- the notes 2.0 reads too

test('the log holds no address and no path, and keeps its newest half', () => {
  assert.equal(notes.clean('failed at "C:\\Users\\Ana\\x" from https://a.test/?q=1 now'), 'failed at <path> from <url> now');
  assert.equal(notes.clean('~x a/b pl\u0007ain'), '<path> <path> plain');
  assert.equal(notes.clean('x'.repeat(500)).length, 200);
  let log = '';
  for (let i = 0; i < 4000; i++) log = notes.withLine(log, `${i} stage détail`);
  assert.ok(Buffer.byteLength(log) <= notes.LOG_MAX);
  assert.ok(log.endsWith('3999 stage détail\n'));
  assert.match(log, /^\d+ stage détail\n/);
});

test('a tried version waits a day, and a failed one is told until it or a later one runs', (t) => {
  const at = folder(t);
  assert.ok(notes.triedRecently('2.1.0 1000', '2.1.0', 1000 + notes.TRIED_FOR - 1));
  assert.ok(!notes.triedRecently('2.1.0 1000', '2.1.0', 1000 + notes.TRIED_FOR));
  assert.ok(!notes.triedRecently('2.1.0 1000', '2.1.1', 1001));
  assert.ok(!notes.triedRecently('2.1.0', '2.1.0', 0));
  notes.noteTried(at, '2.1.0');
  assert.ok(notes.wasTried(at, '2.1.0') && notes.installFailed(at, '2.1.0') && !notes.installFailed(at, '2.1.1'));
  notes.forgetTried(at);
  assert.ok(!notes.wasTried(at, '2.1.0'));
  notes.noteFailed(at, '2.1.0', 'space');
  assert.equal(readFileSync(path.join(at, 'update-failed'), 'utf8'), '{"version":"2.1.0","reason":"space"}', '2.0 reads this shape');
  assert.deepEqual(notes.failedInstall(at, '2.0.0'), { version: '2.1.0', reason: 'space' });
  assert.equal(notes.failedInstall(at, '2.1.0'), null);
  writeFileSync(path.join(at, 'update-failed'), '{"version":"2.1.0","reason":"later-word"}');
  assert.equal(notes.readFailed(at)?.reason, 'other');
  notes.forgetFailed(at);
  assert.equal(notes.readFailed(at), null);
  assert.throws(() => notes.noteTried(path.join(at, 'gone'), '2.1.0'), 'an install that leaves no marker does not start');
});

test('a refusal of the system becomes the reason the screen has words for', () => {
  assert.deepEqual(['ENOSPC', 'EACCES', 'EPERM', 'UNKNOWN', 'EIO'].map((code) => notes.reasonOf({ code })), ['space', 'blocked', 'blocked', 'blocked', 'other']);
});

// ---- when it installs

test('progress is a whole percent, or megabytes with no size, a few times a second', () => {
  assert.deepEqual(rules.downloading(199, 200), { phase: 'downloading', percent: 99 });
  assert.deepEqual(rules.downloading(250, 200), { phase: 'downloading', percent: 100 });
  assert.deepEqual(rules.downloading(12_500_000, null), { phase: 'downloading', mb: 12 });
  const meter = rules.createMeter();
  const shown = Array.from({ length: 1000 }, (_, i) => meter(1, 1000, i / 10)).filter(Boolean);
  assert.deepEqual(shown, [{ phase: 'downloading', percent: 0 }]);
  assert.deepEqual(meter(0, 1000, 400), { phase: 'downloading', percent: 100 });
  assert.equal(meter(0, 1000, 5000), null, 'the same percent is not said twice');
});

test('a window before its first paint counts as seen, and tests never update', () => {
  assert.ok(rules.countsAsVisible(false, false, false) && rules.countsAsVisible(true, true, false));
  assert.ok(!rules.countsAsVisible(true, false, false) && !rules.countsAsVisible(true, true, true));
  assert.ok(rules.eligibleForUpdates(true, false, false));
  assert.ok(!rules.eligibleForUpdates(false, false, false) && !rules.eligibleForUpdates(true, true, false) && !rules.eligibleForUpdates(true, false, true));
});

test('an idle install gives way to work, a setup or a draft, and opens the engine again', async () => {
  const trace: string[] = [];
  const parts = (over: Partial<rules.Admission> = {}): rules.Admission => ({
    close: async () => { trace.push('close'); return () => trace.push('open'); },
    editing: () => false, mark: () => { trace.push('mark'); }, unmark: () => { trace.push('unmark'); }, ...over,
  });
  const run = async (who: rules.Who, over?: Partial<rules.Admission>, gate: rules.Gate = { setups: 0, installing: false }) => {
    trace.length = 0;
    return { admitted: await rules.admit(gate, who, parts(over)), gate, trace: trace.join(' ') };
  };
  const good = await run('later');
  assert.deepEqual([good.admitted, good.trace, good.gate.installing], [true, 'close mark', true]);
  const second = await run('owner', {}, good.gate);
  assert.deepEqual([second.admitted, second.trace, second.gate.installing], [false, '', true]);
  assert.ok(!rules.beginSetup(good.gate), 'no setup begins after the decision');
  assert.equal((await run('later', { close: async () => null })).admitted, false);
  assert.equal((await run('later', { editing: () => true })).trace, 'close open');
  let looks = 0;
  const late = await run('later', { editing: () => ++looks > 1 });
  assert.deepEqual([late.admitted, late.trace, late.gate.installing], [false, 'close mark unmark open', false], 'a draft does not cost the update a day');
  const full = await run('later', { mark: () => { throw new Error('full'); } });
  assert.deepEqual([full.admitted, full.trace], [false, 'close open']);
  assert.ok((await run('owner', { editing: () => true, mark: () => { throw new Error('full'); } })).admitted, 'the person asked');
  assert.equal((await run('owner', {}, { setups: 1, installing: false })).trace, '');
});

test('no setup starts while the engine is still answering', async () => {
  const gate: rules.Gate = { setups: 0, installing: false };
  let answer: (value: null) => void = () => {};
  const deciding = rules.admit(gate, 'later', { close: () => new Promise((resolve) => { answer = resolve; }), editing: () => false, mark: () => {}, unmark: () => {} });
  assert.ok(!rules.beginSetup(gate));
  answer(null);
  assert.equal(await deciding, false);
  assert.ok(rules.beginSetup(gate));
});

test('the installer gets the folder last and unquoted, and never one that holds the data', () => {
  assert.equal(rules.installerLine('E:\\Program Files\\Faber', 'C:\\Users\\Ana B\\Faber', 'tray', 42),
    '/S /UPDATE /AFTER=tray /PID=42 /STATE="C:\\Users\\Ana B\\Faber" /D=E:\\Program Files\\Faber');
  assert.match(rules.installerLine('\\\\?\\E:\\Faber', 'C:\\d', 'window', 1)!, /\/AFTER=window .*\/D=E:\\Faber$/);
  assert.match(rules.installerLine('\\\\?\\UNC\\pc\\share\\Faber', 'C:\\d', 'tray', 1)!, /\/D=\\\\pc\\share\\Faber$/);
  for (const [into, data] of [['C:\\a', 'c:\\A\\data'], ['C:\\a\\app', 'C:\\a'], ['C:\\a', 'C:\\A'], ['relative', 'C:\\d'], ['\\\\?\\Volume{1}\\x', 'C:\\d']]) {
    assert.equal(rules.installerLine(into!, data!, 'tray', 1), null, `${into} with ${data}`);
  }
  assert.ok(rules.installerLine('C:\\Faber', 'C:\\Faber data', 'tray', 1), 'a longer name is another folder');
});
