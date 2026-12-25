// The control of the computer through the engine's real entry, started as the desktop starts it: who gets it, and that taking it
// back ends the process that holds it. Its program is a stand-in whose digest the test's own catalog pins; the CLI is the fake one.
import assert from 'node:assert/strict';
import { type ChildProcess, fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { calls, environment } from '../../../scripts/compare/engine.mjs';
import { SERVER } from '../../../src/engine/computer.ts';
import { revision } from '../../../src/lib/ids.ts';
import { COMPUTER } from '../../../src/projects/tools/kits/store.ts';
import { launchFiles } from '../../../src/projects/tools/runtime/bundles.ts';
import { NO_BYTECODE, SITE } from '../../../src/projects/tools/runtime/integrity.ts';
import { recordInterpreter } from '../../../src/projects/tools/runtime/interpreter.ts';
import { instructionsOf } from '../../../src/projects/tools/runtime/words.ts';
import { get as lockText } from '../../../src/projects/runtime-locks/locks.ts';
import type { ToolItem } from '../../../src/shared/projects.ts';
import { temporaryFolder } from '../temp.ts';

// Removed after every engine ended.
const worlds = temporaryFolder('host-computer');
const root = join(import.meta.dirname, '../../..');
const put = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

/** A data folder where the person installed it, and the catalog that pins what is there. */
const installed = async (world: string): Promise<void> => {
  const row = json(join(root, 'src/projects/tools/tools.json')).runtimes.find(({ id }: ToolItem) => id === COMPUTER);
  const item: ToolItem = { ...row, runtime: { ...row.runtime, sha256: revision('whole'), size: 5 } };
  const bundle = json(join(root, 'src/projects/tools/runtime/bundles.json'))[COMPUTER];
  const { lock } = bundle.platforms.windows;
  put(join(world, 'catalog/tools.json'), JSON.stringify({ kits: [], skills: [], runtimes: [item] }));
  put(join(world, 'catalog/bundles.json'), JSON.stringify({ [COMPUTER]: { ...bundle, assets: [], platforms: { windows: { lock, wheels: [] } } } }));
  const store = join(world, 'data/tools');
  const at = join(store, 'runtimes', COMPUTER);
  const files = { source: 'whole', 'instructions/SKILL.md': instructionsOf(item), 'requirements.txt': (await lockText(lock)) as string, '.venv/pyvenv.cfg': '', '.venv/Scripts/python.exe': 'python', [`${SITE}/${NO_BYTECODE[0]}`]: NO_BYTECODE[1], ...(await launchFiles(item)) };
  for (const [name, text] of Object.entries(files)) put(join(at, name), text);
  await recordInterpreter(at, item);
  put(join(store, 'installed.json'), JSON.stringify({ [COMPUTER]: item.commit }));
};

type Said = { from: 'shell' | 'screen'; message: { k?: string; id?: number; name?: string; ok?: unknown; err?: unknown; event?: string; payload?: { type?: string; message?: { role: string; text: string } } } };
/** The engine as the main process starts it: `src/host/main.ts`, its parent port, and one screen. */
class Desktop {
  readonly said: Said['message'][] = [];
  private readonly child: ChildProcess;
  private next = 1;
  private stderr = '';
  constructor(world: string, windowsPid: number) {
    this.child = fork(join(root, 'src/host/main.ts'), [join(world, 'catalog')], { cwd: world, env: environment(world, ['claude']), execArgv: ['--import', pathToFileURL(join(import.meta.dirname, 'support/desktop_side.ts')).href], silent: true });
    this.child.stderr?.on('data', (text) => void (this.stderr = `${this.stderr}${text}`.slice(-4000)));
    this.child.on('message', ({ from, message }: Said) => {
      if (from === 'shell' && message.k === 'call') this.child.send({ to: 'engine', message: { k: 'done', id: message.id, ok: null } });
      this.said.push(message);
    });
    this.child.send({ to: 'engine', message: { k: 'start', dataDir: join(world, 'data'), hidden: true, test: true, version: '0.1.0', commit: '', installedDataDir: null, windowsPid } });
  }
  async when<T>(look: () => T | undefined | false, what: string): Promise<T> {
    for (let n = 0; n < 1200; n += 1) {
      const found = look();
      if (found) return found;
      assert.equal(this.child.exitCode, null, `${what}: ${this.stderr}`);
      await new Promise((done) => setTimeout(done, 50));
    }
    return assert.fail(`${what} never came: ${this.stderr}`);
  }
  async open(): Promise<void> {
    await this.when(() => this.said.some(({ name }) => name === 'ready'), 'the start');
    this.child.send({ to: 'engine', message: { k: 'screen' } });
  }
  async call(command: string, args: object): Promise<any> {
    const id = this.next++;
    this.child.send({ to: 'screen', message: { id, command, args } });
    const answer = await this.when(() => this.said.find((m) => m.k === undefined && m.id === id), command);
    assert.equal(answer.err, undefined, `${command}: ${JSON.stringify(answer.err)}`);
    return answer.ok;
  }
  async end(): Promise<void> {
    if (this.child.exitCode !== null) return;
    const gone = new Promise((done) => this.child.once('exit', done));
    this.child.send({ to: 'engine', message: { k: 'call', id: 1, name: 'shutDown', args: null } });
    const late = setTimeout(() => this.child.kill(), 15_000);
    await gone;
    clearTimeout(late);
  }
}
const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** A project's reply under way in an engine that knows this process as the owner of the windows, or nobody. */
const working = async (t: { after(work: () => Promise<void>): void }, windowsPid: number) => {
  const world = join(worlds, String(windowsPid));
  for (const folder of ['home', 'tmp', 'data', 'fake', 'site/.git']) mkdirSync(join(world, folder), { recursive: true });
  await installed(world);
  put(join(world, 'data/projects.json'), JSON.stringify([{ id: 'p', name: 'site', path: join(world, 'site') }]));
  put(join(world, 'fake/use.json'), JSON.stringify({ claude: 'claude/interrupt.jsonl' }));
  const app = new Desktop(world, windowsPid);
  t.after(() => app.end());
  await app.open();
  await app.call('save_settings', { patch: { seeOtherWindows: true, permissions: 'dontAsk' } });
  const id: string = await app.call('send', { req: { area: 'project', projectId: 'p', text: 'Write a 600-word essay about the history of bread.', images: [], files: [], choice: { vendor: 'claude' } } });
  await app.when(() => app.said.some(({ payload }) => payload?.type === 'message' && payload.message?.role === 'assistant' && payload.message.text !== ''), 'the first words');
  const talks = () => calls(world).filter((call) => call.args.join(' ').includes('stream-json'));
  return { world, app, id, talks, file: join(world, 'data/computer-control', `${id}.json`) };
};
const windows = { skip: process.platform !== 'win32' && 'the control of the computer is only for Windows' };

test('the started app delivers it to the person’s project reply, and switching it off for the project ends its process', windows, async (t) => {
  const { app, id, talks, file } = await working(t, process.pid);
  const [first] = talks();
  assert.ok(first && first.args.join(' ').includes(SERVER), 'the CLI was started with it');
  assert.ok(existsSync(file), 'it answers during the reply');
  await app.call('set_mcp_server', { projectId: 'p', name: SERVER, enabled: false });
  await app.when(() => !alive(first.pid), 'the end of its process');
  assert.ok(!existsSync(file));
  const record = await app.call('open', { id });
  assert.equal(record.messages.at(-1).status, 'stopped');
  await app.call('send', { req: { conversationId: id, area: 'project', text: 'Go on.', images: [], files: [], choice: { vendor: 'claude' } } });
  const next = await app.when(() => talks().find(({ pid }) => pid !== first.pid), 'the next process');
  assert.ok(!next.args.join(' ').includes(SERVER));
});

test('an app that did not say which process owns its windows delivers it to nobody', windows, async (t) => {
  const { talks, file } = await working(t, 0);
  assert.equal(talks().length, 1);
  assert.ok(!talks()[0]?.args.join(' ').includes(SERVER) && !existsSync(file));
});
