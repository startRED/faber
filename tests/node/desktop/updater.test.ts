// The updater itself, over a feed and a download of the test's own: what it keeps, when it installs, and what a failure
// leaves. No installer ever runs: `spawn` is stood in for.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import crypto, { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import timers from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import * as notes from '../../../src/desktop/update/notes.ts';
import { releaseOf, STABLE_FEED, type Fetch } from '../../../src/desktop/update/release.ts';
import { CHECK_EVERY, LOOK_EVERY, PREVIEW_CHECK_EVERY, RETRY_AFTER, START_CHECK } from '../../../src/desktop/update/rules.ts';
import { createUpdater, sweep, type UpdateHost } from '../../../src/desktop/update.ts';
import { temporaryFolder } from '../temp.ts';

// Downloads go to the system's temporary folder: the test's own, on this disk.
const temp = temporaryFolder('updater-temp');
process.env['TMP'] = process.env['TEMP'] = process.env['TMPDIR'] = temp;
const downloads = (): string[] => readdirSync(temp).filter((name) => name.startsWith('faber-update-'));

const key = generateKeyPairSync('ed25519');
const keyId = randomBytes(8);
const encode = (...lines: string[]): string => Buffer.from(`${lines.join('\n')}\n`).toString('base64');
const PUBLIC = encode('untrusted comment: test', Buffer.concat([Buffer.from('Ed'), keyId, key.publicKey.export({ format: 'der', type: 'spki' }).subarray(12)]).toString('base64'));
const installer = Buffer.from('MZ the installer');
const signed = (version: string): string => {
  const comment = `version:${version}`;
  const signature = sign(null, createHash('blake2b512').update(installer).digest(), key.privateKey);
  const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), key.privateKey);
  return encode('untrusted comment: test', Buffer.concat([Buffer.from('ED'), keyId, signature]).toString('base64'), `trusted comment: ${comment}`, global.toString('base64'));
};

interface World {
  /** The version the feed offers; null when it offers nothing. */
  offered: string | null;
  downloadFails: boolean;
  visible: boolean;
  asked: string[];
  did: string[];
  data: string;
  host: UpdateHost;
}
const world = (t: TestContext, over: Partial<UpdateHost> = {}): World => {
  const base = temporaryFolder('updater');
  const [program, data] = [join(base, 'program'), join(base, 'data')];
  mkdirSync(program);
  mkdirSync(data);
  const w = { offered: '2.0.1' as string | null, downloadFails: false, visible: false, asked: [] as string[], did: [] as string[], data } as World;
  const fetch: Fetch = async (url) => {
    w.asked.push(url.startsWith('https://feed') ? 'feed' : 'download');
    if (url.startsWith('https://feed')) {
      if (w.offered === null) return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ version: w.offered, platforms: { 'windows-x86_64': { url: `https://files.test/${w.offered}`, signature: signed(w.offered) } } }));
    }
    return w.downloadFails ? new Response('gone', { status: 500 }) : new Response(installer);
  };
  w.host = {
    version: '2.0.0', exe: join(program, 'faber.exe'), dataDir: data, packaged: true, hidden: false, customData: false, fetch, key: PUBLIC,
    feed: () => 'https://feed.test/latest.json', previews: () => false, windowVisible: () => w.visible, draftDirty: () => false,
    closeAdmission: async () => (w.did.push('reserve'), () => void w.did.push('reopen')),
    noteResume: async () => void w.did.push('resume'),
    shutDown: async () => void w.did.push('shut down'),
    exit: () => void w.did.push('exit'),
    wanted: () => false,
    relaunch: (tray) => void w.did.push(`relaunch ${tray}`),
    announce: () => {},
    ...over,
  };
  t.after(() => sweep(temp));
  return w;
};
const windows = { skip: process.platform !== 'win32' };

/** The updater resolves folders on the disk before it asks anything: how many turns that takes depends on the PC. */
const reached = async (done: () => boolean): Promise<void> => {
  for (const limit = performance.now() + 10_000; !done() && performance.now() < limit; ) await new Promise((next) => setImmediate(next));
  assert.ok(done(), 'the updater never got there');
};

/** `spawn` answers as Windows would, and only writes down what it was asked to start. */
const starting = (t: TestContext, started: string[], fails = false): void => {
  t.mock.method(childProcess, 'spawn', ((file: string, args: string[]) => {
    started.push(`${file} ${args.join(' ')}`);
    const child = Object.assign(new EventEmitter(), { unref: () => {} });
    queueMicrotask(() => (fails ? child.emit('error', Object.assign(new Error('refused'), { code: 'EPERM' })) : child.emit('spawn')));
    return child;
  }) as never);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
};
/** The background loop, run until `done`, then stopped. */
const looping = async (w: World, done: () => boolean): Promise<void> => {
  const stop = new AbortController();
  const loop = createUpdater(w.host).keepUpdated(stop.signal);
  for (const limit = performance.now() + 5_000; !done() && performance.now() < limit; ) await new Promise((next) => setImmediate(next));
  stop.abort();
  await loop;
};

test('the stable manifest is the address every install already reads', () => {
  assert.equal(STABLE_FEED, 'https://github.com/startRED/faber/releases/latest/download/latest.json');
});

test('a version that would leave its temporary folder is no version', () => {
  const manifest = { version: '..\\..\\x', platforms: {} };
  assert.throws(() => releaseOf(manifest, 'windows-x86_64'));
});

test('a missing installer is downloaded again before stopping work', windows, async (t) => {
  const w = world(t);
  starting(t, w.did);
  const updater = createUpdater(w.host);
  await updater.checkNow();
  await fs.unlink(join(temp, downloads()[0]!, 'Faber-setup.exe'));
  await assert.rejects(updater.restartNow(), /error\.update\.failed/);
  assert.deepEqual(w.did, []);
  assert.deepEqual(w.asked, ['feed', 'download', 'feed', 'download']);
  assert.equal(updater.status().phase, 'ready');
});

test('a denied installer does not pin the feed or a restart', windows, async (t) => {
  const w = world(t);
  starting(t, w.did);
  const updater = createUpdater(w.host);
  await updater.checkNow();
  let code = 'EACCES';
  t.mock.method(fs, 'access', async () => { throw Object.assign(new Error('denied'), { code }); });
  syncBuiltinESMExports();
  await updater.checkNow();
  assert.deepEqual(w.asked, ['feed', 'download', 'feed', 'download']);
  for (code of ['EPERM', 'PermissionDenied', 'EBUSY', 'ResourceBusy']) {
    await assert.rejects(updater.restartNow(), /error\.update\.failed/);
    assert.equal(updater.status().phase, 'ready');
  }
  assert.deepEqual(w.did, []);
});

test('a brief scanner lock keeps the download for checking and restart', windows, async (t) => {
  const w = world(t);
  starting(t, w.did);
  const updater = createUpdater(w.host);
  await updater.checkNow();
  const access = fs.access;
  let attempts = 0;
  t.mock.method(fs, 'access', async (file: string) => {
    if (++attempts % 2) throw Object.assign(new Error('scanning'), { code: 'EBUSY' });
    await access(file);
  });
  syncBuiltinESMExports();
  await updater.checkNow();
  await updater.restartNow();
  assert.equal(attempts, 4);
  assert.deepEqual(w.asked, ['feed', 'download']);
  assert.equal(w.did.at(-1), 'exit');
});

test('slow admission still leaves time to verify the installer', windows, async (t) => {
  const w = world(t);
  starting(t, w.did);
  const updater = createUpdater(w.host);
  await updater.checkNow();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const close = w.host.closeAdmission;
  w.host.closeAdmission = async (stopping) => {
    t.mock.timers.tick(2_500);
    return close(stopping);
  };
  const hash = crypto.createHash;
  t.mock.method(crypto, 'createHash', (algorithm: string) => {
    if (algorithm === 'sha256') t.mock.timers.tick(1_000);
    return hash(algorithm);
  });
  syncBuiltinESMExports();
  await updater.restartNow();
  assert.equal(w.did.at(-1), 'exit');
});

test('a slow rehash reopens admission within three seconds', windows, async (t) => {
  const w = world(t);
  starting(t, w.did);
  const updater = createUpdater(w.host);
  await updater.checkNow();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hash = crypto.createHash;
  t.mock.method(crypto, 'createHash', (algorithm: string) => {
    if (algorithm === 'sha256') t.mock.timers.tick(3_000);
    return hash(algorithm);
  });
  syncBuiltinESMExports();
  await assert.rejects(updater.restartNow(), /error\.update\.busy/);
  assert.deepEqual(w.did, ['reserve', 'reopen']);
});

test('a late mismatch drops the changed installer after admission reopens', windows, async (t) => {
  const w = world(t);
  starting(t, w.did);
  const updater = createUpdater(w.host);
  await updater.checkNow();
  writeFileSync(join(temp, downloads()[0]!, 'Faber-setup.exe'), 'MZ changed');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hash = crypto.createHash;
  t.mock.method(crypto, 'createHash', (algorithm: string) => {
    const checking = hash(algorithm);
    if (algorithm === 'sha256') {
      const digest = checking.digest.bind(checking);
      t.mock.method(checking, 'digest', () => {
        t.mock.timers.tick(3_000);
        return digest('hex');
      });
    }
    return checking;
  });
  syncBuiltinESMExports();
  await assert.rejects(updater.restartNow(), /error\.update\.busy/);
  await reached(() => updater.status().phase === 'none');
  assert.deepEqual(w.did, ['reserve', 'reopen']);
});

test('startup announces a saved failure even with updates disabled', async (t) => {
  const w = world(t, { packaged: false, announce: (shown) => w.did.push(shown.failed?.reason ?? '') });
  notes.noteFailed(w.data, '2.0.1', 'space');
  const updater = createUpdater(w.host);
  await reached(() => w.did.length > 0);
  assert.deepEqual(w.did, ['space']);
  assert.deepEqual(updater.status().failed, { version: '2.0.1', reason: 'space' });
  assert.deepEqual(w.asked, []);
});

test('progress uses the failure saved at the last check', windows, async (t) => {
  const w = world(t);
  notes.noteFailed(w.data, '2.0.1', 'space');
  const updater = createUpdater(w.host);
  await updater.checkNow();
  notes.noteFailed(w.data, '2.0.1', 'blocked');
  assert.equal(updater.status().failed?.reason, 'space');
  assert.equal((await updater.checkNow()).failed?.reason, 'blocked');
});

test('the saved preview switch selects the feed and gates the finished download', windows, async (t) => {
  const channels: boolean[] = [];
  const w = world(t, { feed: (on) => (channels.push(on), 'https://feed.test/latest.json') });
  w.offered = '2.0.1-preview.1';
  const file = join(w.data, 'settings.json');
  writeFileSync(file, '{"previews":true}');
  const fetch = w.host.fetch;
  w.host.fetch = async (url, init) => {
    if (url.startsWith('https://files')) writeFileSync(file, '{"previews":false}');
    return fetch(url, init);
  };
  assert.equal((await createUpdater(w.host).checkNow()).phase, 'none');
  assert.deepEqual(channels, [true]);
  assert.deepEqual(w.asked, ['feed', 'download']);
});

test('a background check downloads a new release and installs nothing', windows, async (t) => {
  const w = world(t);
  const updater = createUpdater(w.host);
  assert.deepEqual(await updater.checkNow(), { phase: 'ready' });
  assert.deepEqual([w.asked, w.did], [['feed', 'download'], []]);
});

test('a draft or busy engine skips the installer rehash', windows, async (t) => {
  const hash = t.mock.method(crypto, 'createHash');
  const w = world(t, { closeAdmission: async () => null });
  starting(t, w.did);
  for (const dirty of [true, false]) {
    w.host.draftDirty = () => dirty;
    w.asked.length = 0;
    hash.mock.resetCalls();
    await looping(w, () => w.asked.includes('download'));
    assert.deepEqual(w.asked, ['feed', 'download']);
    assert.equal(hash.mock.calls.filter(({ arguments: args }) => args[0] === 'sha256').length, 1, 'only the download');
  }
});

test('a ready update installs when idle with the window hidden: shut down, then the installer', windows, async (t) => {
  const w = world(t);
  starting(t, w.did);
  await looping(w, () => w.did.includes('exit'));
  assert.equal(w.did.length, 4);
  assert.deepEqual([w.did[0], w.did[1], w.did[3]], ['reserve', 'shut down', 'exit']);
  assert.match(w.did[2]!, /Faber-setup\.exe .*\/AFTER=tray /);
});

test('Faber opened by the person while it closes for an update comes back with its window', windows, async (t) => {
  const w = world(t, { wanted: () => w.did.includes('shut down') });
  starting(t, w.did);
  await looping(w, () => w.did.includes('exit'));
  assert.match(w.did[2]!, /Faber-setup\.exe .*\/AFTER=window /);
  const failed = world(t, { wanted: () => true });
  starting(t, failed.did, true);
  await looping(failed, () => failed.did.some((step) => step.startsWith('relaunch')));
  assert.equal(failed.did.at(-1), 'relaunch false');
});

test('a ready update waits while the window is visible', windows, async (t) => {
  const w = world(t);
  w.visible = true;
  starting(t, w.did);
  await looping(w, () => w.asked.includes('download') && downloads().length > 0);
  await new Promise((next) => setTimeout(next, 20));
  assert.deepEqual(w.did, []);
});

test("the person's own restart installs over the open window, and Faber comes back with it", windows, async (t) => {
  const w = world(t);
  w.visible = true;
  starting(t, w.did);
  const updater = createUpdater(w.host);
  assert.equal((await updater.checkNow()).phase, 'ready');
  await updater.restartNow();
  assert.deepEqual([w.did.length, ...w.did.slice(0, 3), w.did[4]], [5, 'reserve', 'resume', 'shut down', 'exit']);
  assert.match(w.did[3]!, /Faber-setup\.exe .*\/AFTER=window /);
});

test('nothing installs without a downloaded update', windows, async (t) => {
  const w = world(t);
  w.offered = null;
  starting(t, w.did);
  await looping(w, () => w.asked.length > 0);
  await assert.rejects(createUpdater(w.host).restartNow(), /error\.update\.none/);
  assert.deepEqual(w.did, []);
});

test('an installer that changed since it was checked is not run: Faber opens again and says why', windows, async (t) => {
  const w = world(t);
  starting(t, w.did);
  w.host.shutDown = async () => {
    w.did.push('shut down');
    writeFileSync(join(temp, downloads()[0]!, 'Faber-setup.exe'), 'MZ another program');
  };
  const updater = createUpdater(w.host);
  await updater.checkNow();
  await updater.restartNow();
  assert.deepEqual(w.did, ['reserve', 'resume', 'shut down', 'relaunch false']);
  assert.equal(notes.readFailed(w.data)?.version, '2.0.1');
});

test('an installer that does not start leaves a Faber opened again, not a dead one, and records why', windows, async (t) => {
  const w = world(t);
  starting(t, w.did, true);
  await looping(w, () => w.did.some((step) => step.startsWith('relaunch')));
  assert.equal(w.did.at(-1), 'relaunch true');
  assert.ok(!w.did.includes('exit'));
  assert.deepEqual(notes.readFailed(w.data), { version: '2.0.1', reason: 'blocked' });
});

test('a version tried today is still downloaded and offered, and only the unattended install waits', windows, async (t) => {
  const w = world(t);
  starting(t, w.did);
  notes.noteTried(w.data, '2.0.1');
  assert.equal((await createUpdater(w.host).checkNow()).phase, 'ready');
  await looping(w, () => w.asked.filter((what) => what === 'download').length === 2);
  await new Promise((next) => setTimeout(next, 20));
  assert.deepEqual(w.did, []);
});

test('a version that failed to install never hides the release that fixes it, and one taken back is no longer offered', windows, async (t) => {
  const w = world(t);
  const updater = createUpdater(w.host);
  await updater.checkNow();
  // A good kept one is installed first: nothing is looked for.
  await updater.checkNow();
  assert.deepEqual(w.asked, ['feed', 'download']);
  notes.noteFailed(w.data, '2.0.1', 'other');
  await updater.checkNow();
  assert.deepEqual(w.asked.slice(2), ['feed'], 'the one kept is not downloaded again');
  w.offered = '2.0.2';
  assert.equal((await updater.checkNow()).phase, 'ready');
  assert.deepEqual(w.asked.slice(3), ['feed', 'download']);
  notes.noteFailed(w.data, '2.0.2', 'other');
  w.offered = null;
  assert.equal((await updater.checkNow()).phase, 'none');
});

test('a check asked while another runs is answered as failed', windows, async (t) => {
  const w = world(t);
  let answer!: (response: Response) => void;
  w.host.fetch = () => new Promise((resolve) => void (answer = resolve));
  const updater = createUpdater(w.host);
  const first = updater.checkNow();
  await reached(() => answer !== undefined);
  await assert.rejects(updater.checkNow(), /error\.update\.checkFailed/);
  answer(new Response(null, { status: 204 }));
  assert.equal((await first).phase, 'none');
});

test('a manifest that never answers is given up on at its deadline, with nothing downloaded', windows, async (t) => {
  const w = world(t);
  const deadline = new AbortController();
  const given: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => (given.push(ms), deadline.signal));
  w.host.fetch = (url, { signal }) => new Promise((_, reject) => {
    w.asked.push(url);
    const over = (): void => reject(new Error('timed out'));
    if (signal.aborted) return over();
    signal.addEventListener('abort', over);
  });
  const check = createUpdater(w.host).checkNow();
  await reached(() => w.asked.length > 0);
  deadline.abort();
  await assert.rejects(check, /error\.update\.checkFailed/);
  assert.deepEqual([given, w.asked.length, downloads()], [[START_CHECK], 1, []]);
});

/** The background loop on a clock of its own: `passTo` moves it and answers once the loop has looked and rests again. */
const clocked = async (t: TestContext, w: World): Promise<{ passTo: (at: number) => Promise<void>; stop: () => Promise<void> }> => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  // The loop's own pause between two looks: each one is a step the test takes.
  let parked: (() => void) | null = null;
  t.mock.method(timers, 'setTimeout', (() => new Promise<void>((resume) => void (parked = resume))) as never);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const waiting = async (): Promise<() => void> => {
    while (!parked) await new Promise((next) => setImmediate(next));
    const resume: () => void = parked;
    parked = null;
    return resume;
  };
  const stop = new AbortController();
  const loop = createUpdater(w.host).keepUpdated(stop.signal);
  let resume = await waiting();
  return {
    passTo: async (at) => {
      now = at;
      resume();
      resume = await waiting();
    },
    stop: async () => {
      stop.abort();
      resume();
      await loop;
    },
  };
};

test('a download that fails leaves nothing behind and is tried again after ten minutes, not six hours', windows, async (t) => {
  const w = world(t);
  w.downloadFails = true;
  await assert.rejects(createUpdater(w.host).checkNow(), /error\.update\.checkFailed/);
  assert.deepEqual(downloads(), []);
  w.asked.length = 0;
  const { passTo, stop } = await clocked(t, w);
  const downloadsAsked = (): number => w.asked.filter((what) => what === 'download').length;
  assert.equal(downloadsAsked(), 1);
  await passTo(RETRY_AFTER - LOOK_EVERY);
  assert.equal(downloadsAsked(), 1);
  await passTo(RETRY_AFTER);
  assert.equal(downloadsAsked(), 2);
  assert.ok(RETRY_AFTER < CHECK_EVERY);
  await stop();
});

test('with previews on the newest one is on offer within minutes, and the look shows nothing', windows, async (t) => {
  const shown: string[] = [];
  const w = world(t, { version: '2.1.0-preview.4', announce: ({ phase }) => void shown.push(phase) });
  writeFileSync(join(w.data, 'settings.json'), JSON.stringify({ previews: true }));
  w.visible = true;
  w.offered = null;
  const { passTo, stop } = await clocked(t, w);
  await passTo(PREVIEW_CHECK_EVERY - LOOK_EVERY);
  assert.deepEqual(w.asked, ['feed']);
  assert.ok(!shown.includes('checking'), 'nobody asked');
  w.offered = '2.1.0-preview.90';
  await passTo(PREVIEW_CHECK_EVERY);
  assert.deepEqual([w.asked.slice(1), shown.at(-1)], [['feed', 'download'], 'ready']);
  shown.length = 0;
  w.offered = '2.1.0-preview.91';
  await passTo(2 * PREVIEW_CHECK_EVERY);
  assert.deepEqual(w.asked.slice(3), ['feed', 'download'], 'the change that landed next takes its place');
  assert.deepEqual(new Set(shown), new Set(['ready']), 'the one kept stays on offer meanwhile');
  w.downloadFails = true;
  w.offered = '2.1.0-preview.92';
  await passTo(3 * PREVIEW_CHECK_EVERY);
  assert.equal(shown.at(-1), 'ready', 'a newer one that does not arrive costs nothing');
  await stop();
});

test('a newer preview that arrives while the person restarts leaves the kept one to its install', windows, async (t) => {
  const w = world(t, { version: '2.1.0-preview.4' });
  starting(t, w.did);
  writeFileSync(join(w.data, 'settings.json'), JSON.stringify({ previews: true }));
  w.offered = '2.1.0-preview.90';
  const updater = createUpdater(w.host);
  await updater.checkNow();
  w.offered = '2.1.0-preview.91';
  const answer = w.host.fetch;
  const arrive = Promise.withResolvers<void>();
  w.host.fetch = async (url, options) => {
    const response = await answer(url, options);
    if (!url.startsWith('https://feed')) await arrive.promise;
    return response;
  };
  const newer = updater.checkNow();
  await reached(() => w.asked.length === 4);
  assert.equal((await updater.checkNow()).phase, 'ready', 'one is on offer: a second look has not failed');
  // The press is still finding the folders when the download ends.
  const real = fs.realpath;
  t.mock.method(fs, 'realpath', (async (folder: string) => (await newer, real(folder))) as never);
  syncBuiltinESMExports();
  const restart = updater.restartNow();
  arrive.resolve();
  await restart;
  assert.match(w.did.find((what) => what.includes('setup') || what.includes('/UPDATE')) ?? '', /preview\.90/);
  assert.ok(!w.did.some((what) => what.includes('preview.91')));
});

test('a data folder reached through ".." or a junction, or a folder that cannot be resolved, refuses the install', windows, async (t) => {
  const w = world(t);
  const root = join(w.data, '..');
  mkdirSync(join(w.data, 'sub'));
  symlinkSync(w.data, join(root, 'shortcut'), 'junction');
  const refused = async (exe: string, dataDir: string): Promise<void> => {
    await assert.rejects(createUpdater({ ...w.host, exe, dataDir }).checkNow(), /error\.update\.none/, `${exe} with ${dataDir}`);
  };
  await refused(`${w.data}\\sub\\..\\faber.exe`, w.data);
  await refused(join(root, 'shortcut', 'faber.exe'), w.data);
  await refused(join(w.data, 'faber.exe'), join(root, 'shortcut'));
  await refused(join(root, 'missing', 'faber.exe'), w.data);
  await refused(w.host.exe, join(root, 'missing'));
  assert.deepEqual(w.asked, []);
});

test('the sweep removes only finished install folders, never one whose installer runs nor anything else', windows, async (t) => {
  const at = temporaryFolder('updater-sweep');
  const [done, busy, others] = ['faber-update-2.0.1-aB3dE6', 'faber-update-2.0.1-bUsY12', ['faber-update-2.0-backup', 'faber-update-notes', 'faber-update-2.0.1-mine-too', 'something-else']];
  for (const name of [done, busy, ...others]) {
    mkdirSync(join(at, name));
    writeFileSync(join(at, name, 'Faber-setup.exe'), 'MZ');
  }
  writeFileSync(join(at, 'faber-update-2.0-backup', 'mine.txt'), 'the name fits, and Faber did not make it');
  const real = fs.open;
  // Windows refuses to open a running program for writing.
  t.mock.method(fs, 'open', (async (file: string, flags: string) => {
    if (file.includes(busy) && file.endsWith('Faber-setup.exe')) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return real(file, flags);
  }) as never);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  // A folder that is a link goes itself, and what it leads to stays.
  symlinkSync(join(at, 'something-else'), join(at, 'faber-update-2.0.1-lInK34'), 'junction');
  await sweep(at);
  assert.deepEqual(readdirSync(at).sort(), [busy, ...others].sort());
  assert.ok(existsSync(join(at, 'something-else', 'Faber-setup.exe')));
});

test('an installer that found Faber still open skips the install, records why and opens Faber again', () => {
  const script = readFileSync('installer/windows/faber.nsi', 'utf8');
  const part = (name: string): string => new RegExp(`Function ${name.replace('.', '\\.')}\\r?\\n([\\s\\S]*?)FunctionEnd`).exec(script)?.[1] ?? '';
  assert.match(part('WaitForFaber'), /\$\{If\} \$1 <> 0\s+StrCpy \$Reason "open"[\s\S]*?Abort/);
  assert.match(part('.onInstFailed'), /Call NoteFailed\s+Call OpenAgain/);
  assert.match(part('OpenAgain'), /\$After == "tray"[\s\S]*faber\.exe" --autostart[\s\S]*\$After == "window"[\s\S]*faber\.exe"/);
});
