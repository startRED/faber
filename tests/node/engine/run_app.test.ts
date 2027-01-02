// The project's app: what may start, the address it announces, and its end. The programs are streams the test writes to.
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { buildApps } from '../../../src/engine/apps.ts';
import { npmOutside } from '../../../src/engine/run_app.ts';
import { Line, STARTUP, TAIL } from '../../../src/engine/run_app/run.ts';
import type { NativeChild, SpawnOptions } from '../../../src/native/types.ts';
import type { RunAppOutput, RunAppView } from '../../../src/shared/engine.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, keyOf, openDesk, settled, until } from './support/desk.ts';

const root = temporaryFolder('run-app');
let folders = 0;

/** A program that prints what the test writes, and is gone when its tree is ended (or not, when it is `stubborn`). */
const program = () => {
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  const exit = Promise.withResolvers<number>();
  const me = {
    stdout, stderr, monitored: false, stubborn: false, going: Promise.resolve(), terminated: 0, closed: false, exit: (code = 0) => exit.resolve(code),
    child: {
      pid: 1, stdin: new PassThrough(), stdout, stderr, exited: exit.promise, kill: () => {},
      close: () => void (me.closed = true),
      tree: {
        terminate: () => void (me.terminated += 1),
        finish: async () => (await me.going, !me.stubborn),
      },
    } as unknown as NativeChild,
  };
  return me;
};
type Program = ReturnType<typeof program>;

const open = async ({ npm = true } = {}) => {
  const d: Desk = await openDesk({ folder: join(root, String((folders += 1))) });
  const started: { options: SpawnOptions; program: Program }[] = [];
  const held = { budgets: 0 };
  const module = buildApps({
    npm: () => (npm ? { command: 'fake-node', prefix: ['npm-cli.js'] } : null),
    async spawn(options) {
      const made = program();
      started.push({ options, program: made });
      process.nextTick(() => void (made.monitored = made.stdout.listenerCount('data') > 0));
      return made.child;
    },
    budget: () => ((held.budgets += 1), { env: { CARGO_MAKEFLAGS: '-j' }, release: () => void (held.budgets -= 1) }),
  })(d.s);
  Object.assign(d.s, module.gives);
  await module.start?.();
  const ask = async (name: 'run_app_start' | 'run_app_status' | 'run_app_stop', id: string): Promise<RunAppView> =>
    (await module.handlers?.[name]?.({ id }, { outside: false, checkRevoked: () => {} })) as RunAppView;
  const confirm = async (id: string, seen: string): Promise<RunAppView> => (await module.handlers?.run_app_confirm?.({ id, seen }, { outside: false, checkRevoked: () => {} })) as RunAppView;
  return {
    ...d, module, started, held, confirm,
    start: (id: string) => ask('run_app_start', id),
    status: (id: string) => ask('run_app_status', id),
    stopApp: (id: string) => ask('run_app_stop', id),
    output: async (id: string) => (await module.handlers?.run_app_output?.({ id }, { outside: false, checkRevoked: () => {} })) as RunAppOutput,
    conversation: (projectId = 'p') => d.s.conversations.create({ area: 'project', projectId }).id,
    declares: (line: string) => writeFileSync(join(d.project, 'package.json'), JSON.stringify({ scripts: { dev: line } })),
    /** Confirmed and started. */
    async runs(id: string): Promise<Program> {
      const view = await ask('run_app_start', id);
      if (view.phase === 'confirm') assert.equal((await confirm(id, view.seen)).phase, 'starting');
      return started.at(-1)?.program as Program;
    },
  };
};

test('without a ledger to trust no app starts', async () => {
  const d = await open();
  d.declares('vite');
  Object.assign(d.s.routing, { mayWorkAlone: () => false });
  const id = d.conversation();
  assert.equal(await keyOf(d.start(id)), 'reason.runApp.launch');
  Object.assign(d.s.routing, { mayWorkAlone: () => true });
  assert.equal((await d.start(id)).phase, 'confirm');
});
const seenOf = (view: RunAppView): string => (view.phase === 'confirm' ? view.seen : assert.fail(`expected a confirmation, got ${view.phase}`));

test('the app monitor attaches before the next I/O after launch', async () => {
  const d = await open();
  d.declares('vite');
  const id = d.conversation();
  const app = await d.runs(id);
  await settled();
  await d.stopApp(id);
  assert.equal(app.monitored, true);
});

test('the first local address is the page, never one cut in two, and the end tells the last lines', async () => {
  const d = await open();
  d.declares('vite');
  const id = d.conversation();
  const app = await d.runs(id);
  app.stdout.write('https://example.org/\n\x1b[32mURL=http://localhost:5');
  await settled();
  assert.deepEqual(await d.status(id), { phase: 'starting' }, 'a partial address is not a page');
  app.stderr.write('some noise\n');
  app.stdout.write('173/\x1b[0m\nhttp://localhost:7000/\n');
  await settled();
  assert.deepEqual(await d.status(id), { phase: 'running', url: 'http://localhost:5173/' });
  const live = await d.output(id);
  assert.ok(live.since > 0 && live.text.includes('http://localhost:7000/') && !live.text.includes('\x1b'));
  assert.equal(live.command, 'npm run dev');
  app.stdout.write('a'.repeat(12_000));
  for (let line = 0; line < 30; line += 1) app.stdout.write(`\nline ${line}`);
  app.stdout.end();
  app.stderr.end();
  app.exit(1);
  await until(async () => (await d.status(id)).phase === 'notice');
  await settled();
  assert.deepEqual(await d.status(id), { phase: 'notice', reason: 'reason.runApp.exited', output: Array.from({ length: 20 }, (_, n) => `line ${n + 10}`).join('\n') });
  assert.ok(app.closed && app.terminated === 1, 'what it started ends with it');
  assert.equal(d.held.budgets, 0);
});

test('a project of plain pages opens without a program, read only, and only what belongs on the screen', async (t) => {
  const d = await open();
  t.after(() => d.module.stop?.());
  const put = (name: string, text: string): void => {
    mkdirSync(dirname(join(d.project, name)), { recursive: true });
    writeFileSync(join(d.project, name), text);
  };
  const id = d.conversation();
  assert.equal(phaseOf(await d.start(id)), 'reason.runApp.missing');
  put('public/index.html', 'inside');
  const nested = await d.start(id);
  assert.ok(nested.phase === 'running' && nested.url.endsWith('/public/'));
  assert.equal(await (await fetch(nested.url)).text(), 'inside');
  await d.stopApp(id);
  put('index.html', '<h1>Olá</h1>');
  put('css/a b.css', 'h1{}');
  put('menu/index.html', 'menu');
  put('.env', 'SECRET=1');
  put('.git/config', 'x');
  put('id_rsa', 'x');
  put('big.txt', 'á'.repeat(400_000));
  writeFileSync(join(d.project, '../outside.txt'), 'x');
  const view = await d.start(id);
  assert.ok(view.phase === 'running');
  assert.match(view.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal(d.started.length, 0, 'nothing of the project runs');
  const get = (path: string, more?: RequestInit) => fetch(new URL(path, view.url), more);
  const home = await get('/?v=1');
  assert.deepEqual([home.headers.get('content-type'), await home.text()], ['text/html; charset=utf-8', '<h1>Olá</h1>']);
  assert.equal((await get('/css/a%20b.css')).headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal((await (await get('/big.txt')).text()).length, 400_000);
  assert.equal((await get('/big.txt', { method: 'HEAD' })).status, 200);
  const menu = await get('/menu');
  assert.deepEqual([menu.url, await menu.text()], [`${view.url}menu/`, 'menu']);
  for (const no of ['/.env', '/.git/config', '/..%2foutside.txt', '/..%5coutside.txt', '/css', '/none.html', '/%', '/index.html::$DATA', '/.env.', '/.env%20', '/ENV~1', '/id_rsa']) assert.equal((await get(no)).status, 404, no);
  assert.equal((await get('/', { method: 'POST', body: 'x' })).status, 405);
  // A page elsewhere whose name points at this PC says its own name.
  const other = await new Promise<number | undefined>((said) => void httpGet({ host: '127.0.0.1', port: new URL(view.url).port, headers: { Host: 'evil.example' } }, (answer) => said(answer.resume().statusCode)));
  assert.equal(other, 403);
  assert.equal((await d.start(id)).phase, 'running', 'the same one');
  assert.deepEqual(await d.stopApp(id), { phase: 'idle' });
  await assert.rejects(get('/'));
  // A script of the project still comes first.
  d.declares('vite');
  assert.equal((await d.start(id)).phase, 'confirm');
});
const phaseOf = (view: RunAppView): string => (view.phase === 'notice' ? view.reason : view.phase);

test('one that says no address in time is ended with everything it started', async () => {
  const d = await open();
  d.declares('vite');
  const id = d.conversation();
  const app = await d.runs(id);
  app.stdout.write(`${'ä'.repeat(5000)}Still building…`);
  await settled();
  d.clock.tick(STARTUP - 1);
  assert.equal((await d.status(id)).phase, 'starting');
  d.clock.tick(1);
  await settled();
  const view = await d.status(id);
  assert.ok(view.phase === 'notice' && view.reason === 'reason.runApp.noUrl');
  assert.ok(Buffer.byteLength(view.output) <= TAIL && view.output.endsWith('Still building…'));
  assert.equal(app.terminated, 1);
});

test('an address on a line it never ended counts once the time is over', async () => {
  const d = await open();
  d.declares('vite');
  const id = d.conversation();
  const app = await d.runs(id);
  app.stdout.write('http://localhost:5173');
  await settled();
  assert.equal((await d.status(id)).phase, 'starting');
  d.clock.tick(STARTUP);
  assert.deepEqual(await d.status(id), { phase: 'running', url: 'http://localhost:5173/' });
  assert.deepEqual(await d.stopApp(id), { phase: 'stopping' });
  await settled();
  assert.deepEqual(await d.status(id), { phase: 'idle' });
});

test('an edit of the scripts or of npm\'s settings asks again, and nothing starts before the person confirms', async () => {
  const d = await open();
  d.declares('first');
  const id = d.conversation();
  const first = seenOf(await d.start(id));
  await assert.rejects(d.confirm(id, 'something else'), { key: 'error.host.badArgs' });
  d.declares('second');
  const second = seenOf(await d.confirm(id, first));
  writeFileSync(join(d.project, '.npmrc'), 'script-shell=custom-shell\n');
  const third = seenOf(await d.confirm(id, second));
  assert.equal(d.started.length, 0);
  assert.deepEqual(await d.confirm(id, third), { phase: 'starting' });
  const { options } = d.started[0] ?? assert.fail('it never started');
  assert.equal(options.file, 'fake-node');
  assert.deepEqual(options.args, ['npm-cli.js', 'run', 'dev']);
  assert.equal(options.cwd, d.project);
  assert.equal(options.env?.FABER_AGENT_TOKEN, null);
  // Confirmed for the project: another conversation is not asked, only told that the folder is taken.
  const other = d.conversation();
  assert.deepEqual(await d.start(other), { phase: 'notice', reason: 'reason.runApp.busy', output: '' });
  await d.stopApp(id);
  await settled();
  assert.deepEqual(await d.start(other), { phase: 'starting' });
});

test('two starts at once of one folder open one app', async () => {
  const d = await open();
  d.declares('vite');
  const [one, two] = [d.conversation(), d.conversation()];
  const seen = seenOf(await d.start(one));
  const views = await Promise.all([d.confirm(one, seen), d.confirm(two, seen), d.confirm(one, seen)]);
  assert.deepEqual(views.map((v) => (v.phase === 'notice' ? v.reason : v.phase)), ['starting', 'reason.runApp.busy', 'starting']);
  assert.equal(d.started.length, 1);
});

test('Stop shows at once, and an address that comes late is not published', async () => {
  const d = await open();
  d.declares('vite');
  const id = d.conversation();
  const app = await d.runs(id);
  const gone = Promise.withResolvers<void>();
  app.going = gone.promise;
  assert.deepEqual(await d.stopApp(id), { phase: 'stopping' });
  app.stdout.write('http://localhost:5173/\n');
  await settled();
  assert.deepEqual(await d.status(id), { phase: 'stopping' });
  gone.resolve();
  await settled();
  assert.deepEqual(await d.status(id), { phase: 'idle' });
});

test('an app that will not end is told so, holds its folder, and can be asked again', async () => {
  const d = await open();
  d.declares('vite');
  const id = d.conversation();
  const app = await d.runs(id);
  app.stubborn = true;
  const { apps } = d.s;
  const refused = keyOf(apps.end({ conversation: id }));
  await settled();
  assert.equal(await refused, 'reason.runApp.stopFailed');
  assert.equal((await d.status(id)).phase, 'stopFailed');
  assert.ok(apps.active('someone else', d.project) && !app.closed);
  assert.equal(d.held.budgets, 1);
  app.stubborn = false;
  await d.stopApp(id);
  await settled();
  assert.deepEqual(await d.status(id), { phase: 'idle' });
  assert.ok(app.closed && !apps.active(id));
});

test('an app counts as running from the click to the end of its tree', async () => {
  const d = await open();
  d.declares('vite');
  const id = d.conversation();
  assert.equal(d.s.apps.running(), false);
  const asked = d.start(id);
  assert.equal(d.s.apps.running(), true, 'it is being read or started');
  await asked;
  assert.equal(d.s.apps.running(), false, 'the confirmation waits for the person and runs nothing');
  await d.runs(id);
  assert.equal(d.s.apps.running(), true);
  await d.stopApp(id);
  await settled();
  assert.equal(d.s.apps.running(), false);
});

test('a project\'s removal and the close of Faber wait for the tree, and nothing starts after', async () => {
  const d = await open();
  d.declares('vite');
  const id = d.conversation();
  const one = await d.runs(id);
  await d.s.apps.end({ project: 'p' });
  assert.ok(one.closed);
  const two = await d.runs(id);
  assert.notEqual(one, two);
  await d.module.stop?.();
  assert.ok(two.closed);
  assert.equal(await keyOf(d.start(id)), 'reason.runApp.launch');
});

test('other package managers, a missing script or a missing npm start nothing', async () => {
  const d = await open({ npm: false });
  const id = d.conversation();
  assert.deepEqual(await d.start(id), { phase: 'notice', reason: 'reason.runApp.missing', output: '' });
  d.declares('vite');
  for (const name of ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb']) {
    writeFileSync(join(d.project, name), '');
    assert.deepEqual(await d.start(id), { phase: 'notice', reason: 'reason.runApp.managerUnsupported', output: '' });
    rmSync(join(d.project, name));
  }
  assert.deepEqual(await d.confirm(id, seenOf(await d.start(id))), { phase: 'notice', reason: 'reason.runApp.managerMissing', output: '' });
  const chat = d.s.conversations.create({ area: 'chat' }).id;
  assert.equal(await keyOf(d.start(chat)), 'error.conversationGone');
  assert.equal(d.started.length, 0);
});

test('npm comes from the PC, never from the project nor from a relative entry of PATH', () => {
  const windows = process.platform === 'win32';
  const install = (at: string): string => {
    const bin = windows ? at : join(at, 'bin');
    const cli = windows ? join(at, 'node_modules/npm/bin/npm-cli.js') : join(at, 'lib/node_modules/npm/bin/npm-cli.js');
    for (const file of [join(bin, windows ? 'npm.cmd' : 'npm'), join(bin, windows ? 'node.exe' : 'node'), cli]) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '');
    }
    return bin;
  };
  const project = join(root, 'npm-project');
  const own = install(project);
  const outside = install(join(root, 'npm-tools'));
  assert.equal(npmOutside('.', project, project), null);
  assert.equal(npmOutside(own, project, project), null);
  // A link outside that leads into the project is the project's.
  const link = join(root, 'npm-link');
  symlinkSync(own, link, 'junction');
  assert.equal(npmOutside(link, project, project), null);
  const found = npmOutside([own, outside].join(windows ? ';' : ':'), project, project);
  assert.equal(dirname(found?.command ?? ''), outside);
  assert.match(found?.prefix[0] ?? '', /npm-cli\.js$/);
});

test('lines without an address are never read as text, and an address between colors, in two reads or past a long line is found', () => {
  const colored = 'x\n  Local: \x1b[36mhttp:\x1b[1m//localhost:\x1b[1m5173\x1b[22m/\x1b[39m\r\n';
  assert.equal(new Line().push(Buffer.from(colored)), 'http://localhost:5173/');
  const cut = new Line();
  assert.equal(cut.push(Buffer.from(`${'a'.repeat(TAIL * 2)} http:/`)), null);
  assert.equal(cut.push(Buffer.from('/localhost:5')), null);
  assert.equal(cut.unfinished(), 'http://localhost:5/');
  assert.equal(cut.push(Buffer.from('173\n')), 'http://localhost:5173/');
  assert.equal(cut.unfinished(), null);
  // One read of a pipe full of the shortest lines: only the loop over its bytes, no text made of any line.
  const { toString } = Buffer.prototype;
  let read = 0;
  Buffer.prototype.toString = function (this: Buffer, ...args: []) {
    read++;
    return toString.apply(this, args);
  };
  try {
    assert.equal(new Line().push(Buffer.from('ab\n'.repeat(21_845))), null);
  } finally {
    Buffer.prototype.toString = toString;
  }
  assert.equal(read, 0);
});
