import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { gitService, installDirs, locate, onlyThese } from '../../../src/host/git.ts';
import { testClock } from '../../../src/lib/clock.ts';
import type { NativeChild, SpawnOptions } from '../../../src/native/index.ts';
import {
  CONFIG_QUERY, FIXED_ARGS, GitError, PERSON_ARGS, configOverrides, executorOver, invocation, pathWithin, personInvocation, repositoryOptions, sameFolder,
  successful, validOid,
} from '../../../src/projects/project/git.ts';
import { maintenanceCall } from '../../../src/projects/project/maintenance.ts';
import { resolveCli } from '../../../src/store/cli.ts';
import { temporaryFolder } from '../temp.ts';

const windows = process.platform === 'win32';
const failsAs = (why: GitError['why']) => (e: unknown): boolean => e instanceof GitError && e.why === why;

test('null object ids are not ids', () => {
  for (const width of [40, 64]) {
    assert.equal(validOid('0'.repeat(width)), false);
    assert.ok(validOid('a'.repeat(width)));
  }
  assert.equal(validOid('a'.repeat(41)), false);
  assert.equal(validOid(`${'a'.repeat(40)}\n`), false);
});

test('path identity follows the platform', () => {
  assert.ok(sameFolder('/data/copies/a', '/data/copies/a'));
  assert.ok(pathWithin('/data/copies/a/nested', '/data/copies/a'));
  assert.equal(pathWithin('/data/copies/another', '/data/copies/a'), false);
  if (windows) {
    assert.ok(sameFolder('\\\\?\\C:\\Data\\Copies\\A', 'c:\\data\\copies\\a\\'));
    assert.ok(sameFolder('C:/Data/Copies/A', 'C:\\DATA\\COPIES\\A'));
    assert.ok(pathWithin('\\\\?\\C:\\DATA\\copies\\a\\nested', 'c:\\data\\Copies\\A'));
    assert.ok(pathWithin('C:\\x', 'C:\\'));
    assert.equal(pathWithin('C:\\data\\copies\\another', 'C:\\DATA\\copies\\a'), false);
  } else assert.equal(sameFolder('/data/Copies/a', '/data/copies/a'), false);
});

test('every program the settings name is switched off, and what is not understood stops the call', () => {
  assert.deepEqual(configOverrides('filter.trap.process\nfilter.trap.required\nhook.lint.command\nhook.lint.event\nhook.ref.enabled\n'), [
    '-c', 'filter.trap.process=', '-c', 'filter.trap.required=false', '-c', 'hook.lint.enabled=false', '-c', 'hook.ref.enabled=false',
  ]);
  assert.deepEqual(configOverrides(''), []);
  assert.deepEqual(configOverrides('hook.unsafe name.command'), ['-c', 'hook.unsafe name.enabled=false']);
  // Names with a space are as good as any: nothing here passes through a shell. How many hooks run at once starts nothing.
  assert.deepEqual(configOverrides('filter.my crypt.clean\nhook.run tests.command\nhook.jobs\n'), ['-c', 'filter.my crypt.clean=', '-c', 'hook.run tests.enabled=false']);
  for (const bad of ['hook..command', 'hook.x.command\nremote.x.url', 'filter.a=b.clean', 'hook.a\tb.command', 'filter.a.clean\n\n']) {
    assert.throws(() => configOverrides(bad), failsAs('command'), bad);
  }
});

test('the fixed options are the ones Faber always gave, in their order', () => {
  const nul = windows ? 'NUL' : '/dev/null';
  const all = [
    `core.hooksPath=${nul}`, 'core.fsmonitor=false', 'core.longpaths=true', 'credential.helper=', 'protocol.allow=never', 'protocol.file.allow=never', 'core.pager=',
    'gc.auto=0', 'maintenance.auto=false', 'commit.gpgSign=false', 'tag.gpgSign=false', 'submodule.recurse=false', 'core.sparseCheckout=false',
    `core.attributesFile=${nul}`, 'diff.external=', 'log.showSignature=false',
  ];
  assert.deepEqual(invocation('w', ['status']).args, [...all.flatMap((config) => ['-c', config]), 'status']);
  const persons = all.filter((config) => !/^core\.(?:hooksPath|attributesFile)|^commit\.gpgSign/.test(config));
  assert.deepEqual(personInvocation('w', ['add']).args, [...persons.flatMap((config) => ['-c', config]), 'add']);
});

test('the settings question follows a call that names its repository', () => {
  const named = invocation('w', ['--git-dir=g', '--work-tree=w', 'status', '--git-dir=late']);
  assert.deepEqual(repositoryOptions(named.args), ['--git-dir=g', '--work-tree=w']);
  assert.deepEqual(repositoryOptions(invocation('w', ['status']).args), []);
});

test('a comparison that found differences is a success, a command error is not', () => {
  assert.ok(successful(['diff', '--no-index', 'a', 'b'], 0));
  assert.ok(successful(['diff', '--no-index', 'a', 'b'], 1));
  assert.equal(successful(['diff', '--no-index', 'a', 'b'], 2), false);
  assert.equal(successful(['diff', '--no-index', 'a', 'b'], null), false);
  assert.equal(successful(['diff', 'HEAD'], 1), false);
});

test('an expired request never reaches a runner', async () => {
  const never = executorOver(() => assert.fail('ran'), maintenanceCall);
  await assert.rejects(never.executeWindow(invocation('w', ['status'], performance.now()), 0, 10), failsAs('command'));
  await assert.rejects(gitService({ find: () => assert.fail('looked'), spawn: () => assert.fail('ran') }).executeWindow(invocation('w', ['status'], 0), 0, 10), failsAs('command'));
});

test('git installed while Faber is open is found in its standard folders, and only as a program', () => {
  const env: Record<string, string> = { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\Newcomer\\AppData\\Local' };
  for (const installed of ['C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Users\\Newcomer\\AppData\\Local\\Programs\\Git\\cmd\\git.exe']) {
    const pc = { windows: true, exists: (path: string) => path === installed, read: () => '' };
    assert.deepEqual(resolveCli('git', installDirs(true, (name) => env[name]), pc), { command: installed, prefix: [] });
    if (windows) assert.equal(locate(() => null, env, pc), installed);
  }
  assert.equal(installDirs(false, (name) => env[name]), '');
  assert.equal(installDirs(true, () => undefined), '');
  const pc = { windows, exists: () => false, read: () => '' };
  assert.equal(locate(() => ({ command: 'git', prefix: [] }), {}, pc), null, 'a bare name');
  assert.equal(locate(() => ({ command: 'C:\\node.exe', prefix: ['git.js'] }), {}, pc), null, 'a script');
});

test('nothing Faber was started with reaches git but the names on the list', () => {
  const env = { Path: 'p', SYSTEMROOT: 's', ANTHROPIC_API_KEY: 'k', GIT_DIR: 'elsewhere', GIT_ASKPASS: 'asks', HOME: 'h' };
  assert.deepEqual(onlyThese(env, windows ? ['PATH', 'SystemRoot'] : ['Path', 'SYSTEMROOT'], { GIT_TERMINAL_PROMPT: '0' }), {
    ANTHROPIC_API_KEY: null, GIT_DIR: null, GIT_ASKPASS: null, HOME: null, GIT_TERMINAL_PROMPT: '0',
  });
});

// ---- the service, over programs that never start ----

interface Fake {
  readonly stdin: PassThrough;
  readonly options: SpawnOptions;
  readonly out: PassThrough;
  readonly err: PassThrough;
  ended: boolean;
  exit(code: number): void;
}
/** Each program started answers from `says`; one it says nothing about hangs until it is ended. */
const computer = (says: (args: readonly string[], program: Fake) => void) => {
  const started: Fake[] = [];
  const spawn = async (options: SpawnOptions): Promise<NativeChild> => {
    const { promise: exited, resolve } = Promise.withResolvers<number>();
    const [out, err] = [new PassThrough(), new PassThrough()];
    const fake: Fake = {
      options, out, err, stdin: new PassThrough(), ended: false,
      exit(code) {
        out.end();
        err.end();
        resolve(code);
      },
    };
    const terminate = (): void => {
      fake.ended = true;
      fake.exit(1);
    };
    started.push(fake);
    setImmediate(() => says(options.args ?? [], fake));
    return {
      pid: 1, stdin: fake.stdin, stdout: out, stderr: err, exited, kill: terminate, close: () => {}, [Symbol.dispose]: () => {},
      tree: { terminate, finish: async () => (terminate(), true) },
    } as unknown as NativeChild;
  };
  return { started, spawn };
};
const EXE = windows ? 'C:\\Git\\git.exe' : '/usr/bin/git';
const isQuery = (args: readonly string[]): boolean => args.includes('--get-regexp');
const service = (answer: (args: readonly string[], program: Fake) => void, keys = '') => {
  const pc = computer((args, program) => {
    if (!isQuery(args)) return answer(args, program);
    program.out.write(keys);
    program.exit(keys ? 0 : 1);
  });
  return { ...pc, git: gitService({ spawn: pc.spawn, find: () => EXE, env: { PATH: 'p', HOME: 'h', GIT_DIR: 'x' } }) };
};

test('a call asks what the repository would start, turns it off, and runs git itself with a clean environment', async () => {
  const { git, started } = service((_, program) => { program.out.write('ok\n'); program.exit(0); }, 'filter.lfs.smudge\n');
  const call = invocation('w', ['--git-dir=g', 'status']);
  assert.deepEqual(await git.execute(call), { success: true, stdout: Buffer.from('ok\n') });
  assert.deepEqual(started.map(({ options }) => options.args), [['--git-dir=g', ...CONFIG_QUERY], ['-c', 'filter.lfs.smudge=', ...call.args]]);
  for (const { options } of started) {
    assert.equal(options.file, EXE);
    assert.equal(options.cwd, 'w');
    assert.equal(options.env?.GIT_DIR, null);
    assert.equal(options.env?.HOME, null);
    assert.equal(options.env?.GIT_CONFIG_NOSYSTEM, '1');
    assert.equal(options.env?.GIT_TERMINAL_PROMPT, '0');
    assert.ok(!('PATH' in (options.env ?? {})), 'PATH stays');
  }
});

test('without an answer about the settings nothing runs', async () => {
  for (const bad of ['remote.x.url\n', `filter.${'x'.repeat(65 * 1024)}.clean\n`]) {
    const { git, started } = service(() => assert.fail('ran'), bad);
    await assert.rejects(git.execute(invocation('w', ['status'])), failsAs('command'));
    assert.equal(started.length, 1);
  }
});

test('a page of a listing drops what comes before it and ends git at the first byte too many', async () => {
  const { git, started } = service((_, program) => {
    for (const piece of ['disc', 'ard\0fir', 'st\0second\0third\0']) program.out.write(piece);
  });
  const out = await git.executeWindow(invocation('w', ['ls-files']), 8, 6);
  assert.deepEqual([out.success, out.stdout.toString()], [true, 'first\0s']);
  assert.ok(started[1]?.ended, 'git was ended, not waited for');
});

test('a command that says nothing is ended at its deadline', async () => {
  const { git, started } = service(() => {});
  await assert.rejects(git.execute(invocation('w', ['status'], performance.now() + 60)), failsAs('command'));
  assert.ok(started.at(-1)?.ended);
});

test('only the save receives the literal path list on stdin', async () => {
  const { git, started } = service((_args, program) => program.exit(0));
  const stdin = ':(top,literal)a b\0:(top,literal)c\0';
  await git.executePerson({ ...personInvocation('w', ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], performance.now() + 5000), stdin });
  assert.deepEqual(started.map((program) => program.stdin.read()), [null, Buffer.from(stdin)]);
});

test("the person's save has their environment, its last words and an end", async () => {
  const { git, started } = service((args, program) => {
    if (args.includes('hangs')) return;
    program.out.write(`${'x'.repeat(100_000)}OUT`);
    program.err.write('ERR');
    program.exit(1);
  });
  await assert.rejects(git.executePerson(personInvocation('w', ['commit'])), failsAs('command'), 'no deadline, no call');
  assert.equal(started.length, 0);
  const out = await git.executePerson(personInvocation('w', ['commit'], performance.now() + 5000));
  assert.equal(out.success, false);
  assert.equal(out.stdout.length, 4096 + 3);
  assert.ok(out.stdout.toString().endsWith('OUTERR'));
  const env = started[1]?.options.env ?? {};
  assert.ok(!('HOME' in env) && !('GIT_CONFIG_GLOBAL' in env), 'their identity and settings are found');
  assert.ok(!('GIT_LITERAL_PATHSPECS' in env), 'a pattern in a hook of theirs means what it means to them');
  assert.equal(env.GIT_DIR, null);
  await assert.rejects(git.executePerson(personInvocation('w', ['hangs'], performance.now() + 60)), failsAs('timeout'));
  assert.ok(started.at(-1)?.ended);
});

test('housekeeping has its memory limited, and a program that does not start is a process error', async () => {
  const { git, started } = service((_, program) => program.exit(0));
  await git.maintain('r');
  assert.equal(started[2]?.options.memoryCap, 256 * 1024 * 1024);
  assert.deepEqual(started[2]?.options.args, maintenanceCall('r').args);
  const broken = gitService({ find: () => EXE, spawn: () => Promise.reject(new Error('no')) });
  await assert.rejects(broken.execute(invocation('w', ['status'])), failsAs('process'));
});

test('housekeeping stopped at its limit takes its own lock back, and never one that was there', async () => {
  const lock = join(temporaryFolder('git-lock'), 'maintenance.lock');
  const pc = computer((args, program) => {
    if (isQuery(args)) return program.exit(1);
    if (!args.includes('maintenance')) {
      program.out.write(`${lock}\n`);
      return program.exit(0);
    }
    if (!existsSync(lock)) writeFileSync(lock, 'ours');
  });
  const git = gitService({ spawn: pc.spawn, find: () => EXE, env: {}, housekeeping: 30 });
  await assert.rejects(git.maintain('r'), failsAs('command'));
  assert.equal(existsSync(lock), false);
  writeFileSync(lock, 'theirs');
  await assert.rejects(git.maintain('r'), failsAs('command'));
  assert.equal(readFileSync(lock, 'utf8'), 'theirs');
});

test('a git that writes is over only once nothing it started is left, and one that cannot be asked about is asked again a second later', async () => {
  for (const person of [false, true]) {
    const pc = computer((args, program) => {
      if (isQuery(args)) return program.exit(1);
      if (args.includes('rev-parse')) return program.exit(0);
    });
    const clock = testClock();
    let [asked, closed, over] = [0, false, false];
    const spawn = async (options: SpawnOptions): Promise<NativeChild> => {
      const child = await pc.spawn(options);
      if (!options.args?.includes(person ? 'commit' : 'maintenance')) return child;
      const finish = async (): Promise<boolean> => (child.tree.terminate(), ++asked > 1);
      return { ...child, tree: { ...child.tree, finish }, close: () => (closed = true) } as unknown as NativeChild;
    };
    const git = gitService({ spawn, clock, find: () => EXE, env: {}, housekeeping: 30 });
    const work = person ? git.executePerson(personInvocation('w', ['commit'], performance.now() + 30)) : git.maintain('r');
    const failed = assert.rejects(work, failsAs(person ? 'timeout' : 'command')).then(() => (over = true));
    while (asked === 0) await new Promise((done) => setTimeout(done, 5));
    clock.tick(900);
    await new Promise(setImmediate);
    assert.deepEqual([asked, closed, over], [1, false, false], 'nobody lets go of what may still run');
    clock.tick(100);
    await failed;
    assert.deepEqual([asked, closed], [2, true]);
  }
});

test('Git waits for its first lookup and keeps the answer after a timeout', async (t) => {
  const root = temporaryFolder('git-first');
  const before = process.env.PATH;
  const file = join(root, windows ? 'git.exe' : 'git');
  writeFileSync(file, '');
  const info = await fs.stat(file);
  const slow = Promise.withResolvers<void>();
  process.env.PATH = root;
  const stat = t.mock.method(fs, 'stat', async (path: string) => {
    if (path !== file) throw new Error('missing');
    await slow.promise;
    return info;
  });
  syncBuiltinESMExports();
  t.after(() => {
    process.env.PATH = before;
    stat.mock.restore();
    syncBuiltinESMExports();
  });
  const clock = testClock();
  const pc = computer((_, program) => program.exit(0));
  const git = gitService({ clock, spawn: pc.spawn, env: {} });
  const first = git.refresh();
  assert.equal(git.missing(), undefined);
  clock.tick(10_000);
  await assert.rejects(Promise.resolve(first), failsAs('command'));
  assert.equal(git.missing(), undefined);
  const call = git.execute(invocation(root, ['status']));
  assert.equal(pc.started.length, 0);
  slow.resolve();
  await call;
  assert.equal(git.missing(), false);
  assert.equal(pc.started[0]?.options.file, file);
  assert.equal(stat.mock.calls.filter(({ arguments: args }) => args[0] === file).length, 1);
});

test('Git keeps its last result during an asynchronous refresh', async (t) => {
  const root = temporaryFolder('git-refresh');
  const before = process.env.PATH;
  process.env.PATH = root;
  const file = join(root, windows ? 'git.exe' : 'git');
  writeFileSync(file, '');
  const stat = fs.stat;
  let installed = true;
  const asked = t.mock.method(fs, 'stat', async (path: string) => {
    if (installed && path === file) return stat(file);
    throw new Error('missing');
  });
  syncBuiltinESMExports();
  t.after(() => {
    process.env.PATH = before;
    asked.mock.restore();
    syncBuiltinESMExports();
  });
  const git = gitService({ env: {} });
  await git.refresh();
  assert.ok(asked.mock.callCount() > 0);
  assert.equal(git.missing(), false);
  installed = false;
  const done = git.refresh();
  assert.equal(git.missing(), false);
  await done;
  assert.equal(git.missing(), true);
});

test('a git that is missing is looked for again only when asked to', async () => {
  let there = false;
  let looks = 0;
  const git = gitService({ spawn: () => assert.fail('ran'), find: () => (looks++, there ? EXE : null) });
  assert.ok(git.missing());
  await assert.rejects(git.execute(invocation('w', ['status'])), failsAs('process'));
  there = true;
  assert.ok(git.missing());
  assert.equal(looks, 1);
  git.refresh();
  assert.equal(git.missing(), false);
});

test('the port gives every caller the fixed options once, and says when an answer was cut', async () => {
  const { git, started } = service((_, program) => { program.out.write('abcdef'); program.exit(0); });
  const cut = await git.run({ root: 'w', args: ['log'], limit: 3 });
  assert.deepEqual([cut.code, Buffer.from(cut.stdout).toString(), cut.cut], [0, 'abc', true]);
  const whole = await git.run({ root: 'w', args: invocation('w', ['log']).args });
  assert.deepEqual([whole.code, whole.cut], [0, false]);
  assert.deepEqual(started[1]?.options.args, [...FIXED_ARGS, 'log']);
  assert.deepEqual(started[3]?.options.args, [...FIXED_ARGS, 'log']);
  await git.asPerson({ root: 'w', args: ['add'] });
  assert.deepEqual(started[5]?.options.args, [...PERSON_ARGS, 'add']);
});
