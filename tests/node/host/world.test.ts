import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import promises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { systemClock, testClock } from '../../../src/lib/clock.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';

const windows = process.platform === 'win32';
const named = (name: string): string => (windows ? `${name}.exe` : name);

test('a check looks for the CLIs without asking the disk on the main loop, and only a test run finds one in the data folder', async (t) => {
  const [home, onPath, data] = [temporaryFolder('home'), temporaryFolder('path'), temporaryFolder('data')];
  for (const name of Object.keys(process.env)) if (name.startsWith('FABER_')) delete process.env[name];
  Object.assign(process.env, { PATH: onPath, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, FABER_DATA_DIR: data });
  const asked = t.mock.method(fs, 'statSync');
  syncBuiltinESMExports();
  t.after(() => (asked.mock.restore(), syncBuiltinESMExports()));
  const { launcher } = await import('../../../src/host/world.ts');
  const changes: (readonly Vendor[])[] = [];
  const app = await launcher({ standIns: false, changed: (vendors) => void changes.push(vendors) });
  const run = await launcher({ standIns: true, changed: () => {} });
  assert.equal(app.cli('codex'), undefined);
  writeFileSync(join(onPath, named('codex')), '');
  mkdirSync(join(data, 'bin'));
  for (const name of ['codex', 'claude']) writeFileSync(join(data, 'bin', named(name)), '');
  await Promise.all([app.refresh(), app.refresh(), run.refresh()]);
  assert.deepEqual([app.cli('codex')?.command, app.cli('claude')], [join(onPath, named('codex')), undefined]);
  assert.deepEqual([run.cli('codex')?.command, run.cli('local')?.command], [join(data, 'bin', named('codex')), join(data, 'bin', named('claude'))]);
  process.env['FABER_CLI_CODEX'] = '';
  await run.refresh();
  assert.equal(run.cli('codex'), undefined);
  delete process.env['FABER_CLI_CODEX'];
  rmSync(join(onPath, named('codex')));
  await app.refresh();
  assert.deepEqual([app.cli('codex'), changes, asked.mock.callCount()], [undefined, [['codex'], ['codex']], 0]);
  if (!windows) return;
  // Killed while an install had the old one aside.
  const own = join(home, '.local', 'bin');
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, 'codex.exe.0123456789ab.faber-old'), 'old');
  writeFileSync(join(own, '.faber-swap.json'), JSON.stringify({ id: '0123456789ab', files: [{ name: 'codex.exe', had: true, sha256: '0'.repeat(64) }] }));
  const agy = join(home, 'agy', 'bin');
  mkdirSync(agy, { recursive: true });
  const half = join(agy, 'agy.exe.0123456789ab.faber-new');
  writeFileSync(half, 'half');
  writeFileSync(join(agy, '.faber-swap.json'), JSON.stringify({ id: '0123456789ab', files: [{ name: 'agy.exe', had: false, sha256: '0'.repeat(64) }] }));
  await run.refresh();
  assert.ok(existsSync(half) && !existsSync(join(own, 'codex.exe')), 'a test run leaves the person\'s folder alone');
  await Promise.all([app.refresh(), app.refresh()]);
  assert.equal(app.cli('codex')?.command, join(own, 'codex.exe'));
  assert.ok(!existsSync(half));
});

test('a CLI found after startup appears without a refresh', async (t) => {
  const { launcher } = await import('../../../src/host/world.ts');
  const root = temporaryFolder('late-cli');
  const file = join(root, named('codex'));
  writeFileSync(file, '');
  const info = await promises.stat(file);
  const keys = ['PATH', 'FABER_CLI_CLAUDE', 'FABER_CLI_GEMINI', 'FABER_DATA_DIR', 'FABER_CLI_CODEX'];
  const before = new Map(keys.map((key) => [key, process.env[key]] as const));
  Object.assign(process.env, { PATH: root, FABER_CLI_CLAUDE: '', FABER_CLI_GEMINI: '' });
  delete process.env['FABER_DATA_DIR'];
  delete process.env['FABER_CLI_CODEX'];
  const slow = Promise.withResolvers<void>();
  t.mock.method(promises, 'stat', async (path: string) => {
    if (path !== file) throw new Error('missing');
    await slow.promise;
    return info;
  });
  syncBuiltinESMExports();
  t.mock.method(systemClock, 'after', (_ms: number, fire: () => void) => (fire(), () => {}));
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const changes: (readonly Vendor[])[] = [];
  const app = await launcher({ standIns: true, changed: (vendors) => void changes.push(vendors) });
  assert.equal(app.cli('codex'), undefined);
  slow.resolve();
  await new Promise((done) => setImmediate(done));
  assert.deepEqual([app.cli('codex')?.command, changes], [file, [['codex']]]);
});

test('a timed-out refresh keeps a CLI found while it was looking', async (t) => {
  const { launcher } = await import('../../../src/host/world.ts');
  const root = temporaryFolder('overlapping-cli');
  const file = join(root, named('codex'));
  writeFileSync(file, '');
  const info = await promises.stat(file);
  const env = process.env;
  const clock = testClock();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  t.after(() => {
    process.env = env;
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  process.env = { PATH: root, FABER_CLI_CLAUDE: '', FABER_CLI_GEMINI: '' };
  let calls = 0;
  t.mock.method(promises, 'stat', async (path: string) => {
    if (path !== file) throw new Error('missing');
    await (++calls === 1 ? first : second).promise;
    return info;
  });
  syncBuiltinESMExports();
  t.mock.method(systemClock, 'after', clock.after);
  const changes: (readonly Vendor[])[] = [];
  const starting = launcher({ standIns: true, changed: (vendors) => void changes.push(vendors) });
  await new Promise((done) => setImmediate(done));
  clock.tick(8_000);
  const app = await starting;
  const checking = app.refresh();
  await new Promise((done) => setImmediate(done));
  assert.equal(calls, 2);
  first.resolve();
  await new Promise((done) => setImmediate(done));
  clock.tick(8_000);
  await checking;
  assert.deepEqual([app.cli('codex')?.command, changes], [file, [['codex']]]);
  second.resolve();
  await new Promise((done) => setImmediate(done));
});

test('the CLI of every AI, and the commands Faber runs for Codex, build on the budget the whole PC shares', { skip: !windows }, async () => {
  for (const name of ['CI', 'MAKEFLAGS', 'CARGO_MAKEFLAGS']) delete process.env[name];
  const [{ launcher }, { codexParts }] = [await import('../../../src/host/world.ts'), await import('../../../src/host/codex.ts')];
  const args = ['-e', 'console.log(process.env.CARGO_MAKEFLAGS)'];
  const cli = { command: process.execPath, prefix: [] };
  const lines: string[] = [];
  const { process: agent } = await (await launcher({ standIns: false, changed: () => {} })).open({ cli, args, cwd: import.meta.dirname, env: {} });
  agent.onLine((line) => void lines.push(line));
  await new Promise<void>((done) => agent.onExit(done));
  await agent.kill();
  const command = await codexParts(() => false).spawn({ file: cli.command, args, cwd: import.meta.dirname });
  for await (const piece of command.stdout) lines.push(String(piece).trim());
  await command.exited;
  command.close();
  assert.deepEqual(lines, Array(2).fill('-j --jobserver-auth=faber-build-jobs'));
});
