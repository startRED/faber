// A disposable Windows install. The hosted proof also runs these cases against its release package.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { dist } from '../dist.mjs';

const current = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion';
const once = current + '\\RunOnce';
const remove = current + '\\Uninstall\\';
function registry(action, key, name) {
  const result = spawnSync('reg.exe', [action, key, ...(name ? ['/v', name] : []), ...(action === 'delete' ? ['/f'] : []), '/reg:64'],
    { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
  if (result.error) throw result.error;
  assert.ok(result.status === 0 || (action === 'query' && result.status === 1), result.stderr);
  return result.status === 0 ? result.stdout : undefined;
}

async function until(running, message, check) {
  const end = Date.now() + 120_000;
  let done = false;
  running.exit.then(() => { done = true; }, () => { done = true; });
  while (!check()) {
    if (done) throw new Error(`${message} (exit ${await running.exit})`);
    assert.ok(Date.now() < end, message);
    await pause(20);
  }
}

function start(file, line, env) {
  const child = spawn(file, [line], { windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore', env, timeout: 150_000 });
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { child, exit };
}

async function withHeld(file, action) {
  const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; $f=[IO.File]::Open($env:HELD_FILE,'Open','Read','Read'); [Console]::WriteLine('ready'); [Console]::ReadLine() | Out-Null; $f.Dispose()"],
  { env: { ...process.env, HELD_FILE: file }, windowsHide: true, timeout: 180_000 });
  const exit = new Promise((resolve, reject) => {
    holder.once('error', reject);
    holder.once('close', resolve);
  });
  try {
    await Promise.race([new Promise((resolve) => holder.stdout.once('data', resolve)),
      exit.then((code) => { throw new Error(`Could not hold ${file} (${code})`); })]);
    await action();
    assert.equal(holder.exitCode, null, 'the holder survived');
  } finally {
    if (!holder.stdin.destroyed) holder.stdin.end('\n');
    assert.equal(await exit, 0, 'the holder closed normally');
  }
}

export async function exerciseInstall({ setup, version, folder, work, product, env = process.env }) {
  const at = (...names) => path.join(folder, ...names);
  const journal = (...names) => at('.faber-transaction', ...names);
  const app = at('resources/app.asar');
  const manifest = at('resources/installed-files.txt');
  const uninstall = path.join(work, product + '-remove.exe');
  const update = `/S /NS /UPDATE /D=${folder}`;
  const line = `/S _?=${folder}`;
  const run = (file, args) => start(file, args, env).exit;
  const digest = (name) => createHash('sha256').update(readFileSync(name)).digest('hex');
  const registration = () => registry('query', remove + product, 'DisplayVersion')?.trim().split(/\s+/).at(-1);
  const retry = (suffix = '') => registry('query', once, `!${product}-install${suffix}`)?.trim().split(/REG_SZ\s+/).at(-1);
  const personal = ['own.txt', '.faber-backup/keep.txt'];
  mkdirSync(at('.faber-backup'), { recursive: true });
  for (const name of personal) writeFileSync(at(name), name);
  const kept = () => {
    for (const name of personal) assert.equal(readFileSync(at(name), 'utf8'), name);
  };
  if (product === 'FaberProbe') {
    writeFileSync(at('.faber-install.lock'), '');
    mkdirSync(journal());
    writeFileSync(journal('personal'), 'keep');
    assert.equal(await run(setup, update), 82, 'unknown nonempty journal');
    assert.equal(readFileSync(journal('personal'), 'utf8'), 'keep');
    rmSync(journal('personal'));
    assert.ok(!existsSync(at('.faber-install.lock')));
  }
  // Left by an earlier Electron Faber or put there by hand: names the new Faber brings, in a folder no list describes.
  const locale = 'locales/en-US.pak';
  const leftovers = [locale, 'ffmpeg.dll', 'resources/app.asar', 'faber.exe'];
  const leave = (names, text) => {
    for (const name of names) {
      mkdirSync(path.dirname(at(name)), { recursive: true });
      writeFileSync(at(name), text);
    }
  };
  const asideIn = (place, names, text) => {
    assert.deepEqual(readdirSync(at(place), { recursive: true, withFileTypes: true }).filter((item) => item.isFile())
      .map((item) => path.relative(at(place), path.join(item.parentPath, item.name)).replaceAll('\\', '/')).sort(), names.toSorted());
    for (const name of names) assert.equal(readFileSync(at(place, name), 'utf8'), text);
    rmSync(at(place), { recursive: true });
  };
  leave([...leftovers, 'version'], 'left before');
  assert.equal(await run(setup, `/S /NS /D=${folder}`), 0, 'install over leftovers');
  asideIn('set-aside', leftovers, 'left before');
  assert.equal(readFileSync(at('version'), 'utf8'), 'left before', 'a name the new Faber does not bring');
  rmSync(at('version'));
  copyFileSync(at('uninstall.exe'), uninstall);
  const listed = readFileSync(manifest, 'utf8').trim().split('\r\n');
  assert.ok(listed.includes('resources\\app.asar') && listed.includes('bin\\faber.exe'));
  const snapshot = () => listed.map((name) => digest(at(name)));
  const original = snapshot();
  const whole = () => {
    kept();
    assert.equal(registration(), version);
    assert.equal(retry(), undefined);
    assert.equal(retry('-2'), undefined);
    assert.ok(!existsSync(journal()));
    assert.ok(!readdirSync(folder).some((name) => name.startsWith('.faber-transaction-')));
    assert.deepEqual(snapshot(), original);
  };
  whole();
  rmSync(app);
  assert.equal(await run(setup, update), 0, 'repair');
  whole();

  // 2.0 left no list of its files, only its version in the registry.
  const asTwo = () => {
    assert.equal(spawnSync('reg.exe', ['add', remove + product, '/v', 'DisplayVersion', '/d', '2.0.1-preview.2', '/f', '/reg:64'], { windowsHide: true }).status, 0);
    for (const name of listed) if (!['faber.exe', 'bin\\faber.exe', 'uninstall.exe'].includes(name)) rmSync(at(name));
    leave([locale, 'ffmpeg.dll'], 'left before 2.0');
  };
  asTwo();
  assert.equal(await run(setup, update), 0, 'update 2.0 over the leftovers of an earlier Faber');
  asideIn('set-aside', [locale, 'ffmpeg.dll'], 'left before 2.0');
  whole();

  const collision = at('ffmpeg.dll');
  const list = readFileSync(manifest, 'utf8');
  if (product === 'FaberProbe') {
    const state = `/S /UPDATE /STATE="${folder}" /D=${folder}`;
    const legacy = { ...env, FABER_PROBE_LEGACY: '1' };
    const releaseOnRetry = async (file, marker) => {
      const wait = at(marker);
      writeFileSync(wait, '');
      let installing;
      try {
        await withHeld(file, async () => {
          installing = start(setup, state, legacy);
          await until(installing, marker, () => !existsSync(wait));
        });
        assert.equal(await installing.exit, 0, marker);
      } finally {
        if (installing?.child.exitCode === null) installing.child.kill();
        await installing?.exit;
      }
      whole();
    };
    const lock = at('.faber-install.lock');
    writeFileSync(lock, '');
    await releaseOnRetry(lock, 'wait-for-lock');
    assert.ok(!existsSync(lock));

    const sidecar = at('resources/faber-sidecar.exe');
    writeFileSync(sidecar, 'legacy');
    await withHeld(sidecar, async () => {
      assert.equal(await start(setup, state, legacy).exit, 81, 'busy sidecar');
      assert.match(readFileSync(at('update.log'), 'utf8'), /sidecar is busy: .*\\faber-sidecar\.exe; open in:/);
      whole();
    });
    await releaseOnRetry(sidecar, 'wait-for-sidecar');
    rmSync(sidecar);

    writeFileSync(at('fail-flush'), '');
    assert.equal(await run(setup, state), 2, 'metadata flush failure');
    assert.match(readFileSync(at('update.log'), 'utf8'), /could not flush metadata: .*\\before\.txt/);
    assert.equal(JSON.parse(readFileSync(at('update-failed'), 'utf8')).reason, 'blocked');
    whole();
    rmSync(at('fail-flush'));
    rmSync(at('update.log'));
    rmSync(at('update-failed'));

    for (const tree of ['old', 'new']) {
      const files = journal(tree === 'old' ? 'before.txt' : 'after.txt');
      const leftover = journal(tree, 'bin/faber.exe');
      mkdirSync(journal(product + '.preparing'), { recursive: true });
      mkdirSync(path.dirname(leftover), { recursive: true });
      writeFileSync(files, tree === 'old' ? list : 'bin\\faber');
      copyFileSync(at('bin/faber.exe'), leftover);
      const next = async () => {
        assert.equal(await run(setup, update), 0, `update with ${tree} pending`);
        assert.deepEqual(snapshot(), original);
        assert.equal(await run(uninstall, line), 0, `uninstall with ${tree} pending`);
        assert.equal(registration(), undefined);
        assert.ok(!existsSync(app));
        assert.equal(await run(setup, `/S /NS /D=${folder}`), 0, `install with ${tree} pending`);
        assert.deepEqual(snapshot(), original);
        assert.equal(digest(leftover), digest(at('bin/faber.exe')));
        assert.equal(retry(), undefined);
        assert.equal(retry('-2'), undefined);
        kept();
      };
      if (tree === 'old') await withHeld(leftover, next);
      else {
        await next();
        writeFileSync(files, list);
      }
      assert.equal(await run(setup, update), 0, 'retry deferred cleanup');
      whole();
    }

    const wait = at('wait-for-holder');
    writeFileSync(wait, '');
    const staging = start(setup, `/S /UPDATE /STATE="${folder}" /D=${folder}`, env);
    try {
      await until(staging, 'no staged package', () => existsSync(journal('new/uninstall.exe')));
      await withHeld(journal('new/ffmpeg.dll'), async () => {
        rmSync(wait);
        assert.equal(await staging.exit, 2, 'held staged file');
        assert.match(readFileSync(at('update.log'), 'utf8'), /staged file.*\\new\\ffmpeg\.dll; open in:/);
        assert.deepEqual(snapshot(), original);
      });
    } finally {
      if (staging.child.exitCode === null) staging.child.kill();
      await staging.exit;
    }
    rmSync(at('update.log'));
    rmSync(at('update-failed'));
    assert.equal(await run(setup, update), 0, 'released staged file');
    whole();
  }
  const unlisted = list.replace('ffmpeg.dll\r\n', '');
  assert.notEqual(list, unlisted);
  writeFileSync(manifest, unlisted);
  writeFileSync(collision, 'personal');
  // Somebody has it open: nothing changes, and it stays where it was.
  await withHeld(collision, async () => {
    assert.equal(await run(setup, `/S /UPDATE /STATE="${folder}" /D=${folder}`), 2, 'a held file in the way');
  });
  assert.match(readFileSync(at('update.log'), 'utf8'), /could not be replaced: .*\\ffmpeg\.dll; open in:/);
  rmSync(at('update.log'));
  rmSync(at('update-failed'));
  assert.equal(readFileSync(collision, 'utf8'), 'personal');
  assert.equal(readFileSync(manifest, 'utf8'), unlisted);
  assert.ok(!existsSync(at('set-aside')) && !existsSync(journal()) && retry() === undefined);

  // What is there already stays there: a file in the way and an earlier `set-aside` with the same name.
  writeFileSync(at('set-aside'), 'a file, not a folder');
  leave(['set-aside-2/ffmpeg.dll'], 'earlier');
  assert.equal(await run(setup, update), 0, 'unowned destination');
  assert.equal(readFileSync(at('set-aside'), 'utf8'), 'a file, not a folder');
  assert.equal(readFileSync(at('set-aside-2/ffmpeg.dll'), 'utf8'), 'earlier');
  asideIn('set-aside-3', ['ffmpeg.dll'], 'personal');
  rmSync(at('set-aside'));
  rmSync(at('set-aside-2'), { recursive: true });
  whole();

  // A folder under the name of a file is never moved.
  rmSync(collision);
  mkdirSync(collision);
  assert.equal(await run(setup, `/S /UPDATE /STATE="${folder}" /D=${folder}`), 2, 'a folder in the way');
  assert.match(readFileSync(at('update.log'), 'utf8'), /the folder cannot take this file: ffmpeg\.dll/);
  rmSync(at('update.log'));
  rmSync(at('update-failed'));
  rmSync(collision, { recursive: true });
  assert.equal(await run(setup, update), 0);
  whole();

  let latest = setup;
  if (product === 'FaberProbe') {
    latest = path.join(work, 'FaberProbe-next.exe');
    copyFileSync(setup, latest);
  }
  await withHeld(app, async () => {
    if (product === 'FaberProbe') {
      const saving = start(setup, update, env);
      try {
        await until(saving, 'no partial save', () => existsSync(journal('old/faber.exe')));
        assert.ok(saving.child.kill());
      } finally {
        if (!saving.child.killed && saving.child.exitCode === null) saving.child.kill();
        assert.notEqual(await saving.exit, 0);
      }
      assert.ok(existsSync(journal(product + '.saving')));
      assert.equal(retry(), `"${setup}" /S /UPDATE /D=${folder}`);
    }
    const installing = start(latest, update, env);
    try {
      await until(installing, 'update did not start replacement', () => existsSync(journal('old/faber.exe'))
        && (product !== 'FaberProbe' || retry('-2') === `"${latest}" /S /UPDATE /D=${folder}`));
      assert.ok(existsSync(journal('old/faber.exe')));
      assert.equal(await run(uninstall, line), 83, 'concurrent uninstall must yield');
      assert.equal(await installing.exit, 2, 'held update');
    } finally {
      if (installing.child.exitCode === null) installing.child.kill();
      await installing.exit;
    }
    whole();
    assert.equal(await run(uninstall, line), 82, 'held uninstall');
    whole();
  });

  // A different original makes recovery distinguishable from a successful reinstall of the same bytes.
  writeFileSync(app, 'previous archive');
  writeFileSync(manifest, unlisted);
  writeFileSync(collision, 'personal');
  const cut = start(setup, update, { ...env, FABER_PROBE_CUT: '1' });
  try {
    await until(cut, 'no partial replacement', () =>
      existsSync(journal(product + '.publishing')) && existsSync(app) && !existsSync(at('faber.exe')));
    assert.equal(readFileSync(journal('old/resources/app.asar'), 'utf8'), 'previous archive');
    assert.equal(readFileSync(at('set-aside/ffmpeg.dll'), 'utf8'), 'personal', 'never in the folder that is emptied');
    assert.ok(cut.child.kill(), 'ended the installer during publication');
  } finally {
    if (!cut.child.killed && cut.child.exitCode === null) cut.child.kill();
    assert.notEqual(await cut.exit, 0);
  }
  assert.ok(!existsSync(at('bin/faber.exe')) && existsSync(app));
  const pending = retry();
  assert.equal(pending, `"${setup}" /S /UPDATE /D=${folder}`);
  assert.equal(retry('-2'), undefined);
  await withHeld(app, async () => {
    assert.equal(await run(setup, pending.slice(pending.indexOf('/S'))), 82, 'blocked rollback at sign-in');
    assert.equal(retry(), undefined);
    assert.equal(retry('-2'), pending);
    assert.ok(existsSync(journal(product + '.publishing')));
    assert.equal(readFileSync(journal('old/resources/app.asar'), 'utf8'), 'previous archive');
    assert.ok(!existsSync(at('faber.exe')));
  });
  if (product === 'FaberProbe') {
    await withHeld(app, async () => {
      assert.equal(await run(latest, update), 82, 'newer installer also blocked');
      assert.equal(retry(), `"${latest}" /S /UPDATE /D=${folder}`);
      assert.equal(retry('-2'), undefined);
    });
  }
  assert.equal(await run(latest, update), 0, 'resume after the cut');
  asideIn('set-aside', ['ffmpeg.dll'], 'personal');
  whole();
  assert.equal(await run(uninstall, line), 0, 'uninstall');
  assert.equal(registration(), undefined);
  assert.deepEqual(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((item) => item.isFile())
    .map((item) => path.relative(folder, path.join(item.parentPath, item.name)).replaceAll('\\', '/')).sort(), personal.toSorted());
  kept();
}

async function probe() {
  assert.equal(process.platform, 'win32');
  const { values: { electron } } = parseArgs({ options: { electron: { type: 'string' } } });
  const product = 'FaberProbe';
  const version = '2.1.0';
  const out = path.resolve(import.meta.dirname, '../../dist-probe');
  const folder = path.join(out, product);
  const keys = [['HKCU\\Software\\faberprobe'], [remove + product], [once, '!FaberProbe-install'], [once, '!FaberProbe-install-2'], [current + '\\Run', product]];
  for (const entry of keys) assert.equal(registry('query', ...entry), undefined, 'FaberProbe already registered');
  mkdirSync(out);
  try {
    const temp = path.join(out, 'FaberProbe-temp');
    mkdirSync(temp);
    const env = { ...process.env, TEMP: temp, TMP: temp };
    const { installer } = await dist({ version, product, define: ['FAST'], out, electron });
    await exerciseInstall({ setup: installer, version, product, folder, work: out, env });
  } finally {
    const failures = [];
    for (const entry of keys) {
      try {
        if (registry('query', ...entry) !== undefined) registry('delete', ...entry);
        assert.equal(registry('query', ...entry), undefined);
      } catch (error) { failures.push(error); }
    }
    rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    if (failures.length) throw new AggregateError(failures, 'FaberProbe cleanup');
  }
  console.log('ok  FaberProbe install, repair, collisions, locks, interruption, recovery, uninstall and cleanup');
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) await probe();
