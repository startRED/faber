// The programs Faber holds in a folder: one app for a folder however it is named, and no terminal that outlives its
// conversation or loses what its shell printed.
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import type { ModuleFactory, Services } from '../../../src/contract/ports.ts';
import { buildApps } from '../../../src/engine/apps.ts';
import { nativeBackend, terminalRegistry, terminals, terminalsOf } from '../../../src/engine/terminals.ts';
import { testClock } from '../../../src/lib/clock.ts';
import * as native from '../../../src/native/index.ts';
import type { NativeChild, NativePty } from '../../../src/native/types.ts';
import type { AppEvent } from '../../../src/shared/screen.ts';
import { projectsBench, refusal } from './support/projects.ts';

const program = () => {
  const exit = Promise.withResolvers<number>();
  const me = { ended: false };
  const tree = { terminate: () => void ((me.ended = true), exit.resolve(0)), finish: async () => me.ended };
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  return Object.assign(me, {
    child: { pid: 1, stdin: new PassThrough(), stdout, stderr, exited: exit.promise, kill: () => {}, close: () => {}, tree } as unknown as NativeChild,
    pty: { input: new PassThrough(), output: new PassThrough(), exited: exit.promise, resize: () => {}, close: () => {}, tree } as unknown as NativePty,
  });
};
const settled = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};

test('two names of one folder, a link among them, cannot run two apps', async () => {
  const started: ReturnType<typeof program>[] = [];
  const apps = buildApps({ npm: () => ({ command: 'node', prefix: [] }), spawn: async () => (started.push(program()), started.at(-1)!.child), budget: () => ({ env: {}, release: () => {} }) });
  const routing = (() => ({ port: { mayWorkAlone: () => true } })) as unknown as ModuleFactory<'routing'>;
  const b = await projectsBench({ leaves: [apps], more: { routing } });
  await b.engine.start();
  const app = b.folder('app', { 'package.json': '{"scripts":{"dev":"vite"}}' });
  const alias = join(app, '..', 'alias');
  symlinkSync(app, alias, 'junction');
  const conversationIn = async (path: string): Promise<string> => {
    const { id } = await b.projects.openFolder(path);
    const conversation = b.s.conversations.create({ area: 'project', projectId: id }).id;
    await b.s.conversations.saved(conversation);
    return conversation;
  };
  const confirm = async (conversation: string) => {
    const view = await b.ask('run_app_start', { id: conversation });
    return view.phase === 'confirm' ? b.ask('run_app_confirm', { id: conversation, seen: view.seen }) : view;
  };
  const one = await conversationIn(app);
  assert.equal((await confirm(one)).phase, 'starting');
  // The person added the same folder again by the link's name, and by other letters.
  const other = await conversationIn(process.platform === 'win32' ? alias.toUpperCase() : alias);
  const view = await confirm(other);
  assert.deepEqual([view.phase, (view as { reason?: string }).reason, started.length], ['notice', 'reason.runApp.busy', 1]);
  await b.ask('run_app_stop', { id: one });
  await settled();
});

test('a terminal whose shell starts while its conversation is deleted is ended with it', async () => {
  const shell = program();
  const starting = Promise.withResolvers<void>();
  let begun = false;
  const b = await projectsBench({
    leaves: [terminals],
    around: { native: { ...native, openPty: async () => ((begun = true), await starting.promise, shell.pty) } as unknown as Services['native'] },
  });
  await b.engine.start();
  const { id: project } = await b.projects.openFolder(b.folder('one', {}));
  const id = b.s.conversations.create({ area: 'project', projectId: project, title: 'one' }).id;
  await b.s.conversations.saved(id);
  const opening = refusal(b.ask('terminal_open', { id, cols: 80, rows: 24 }));
  while (!begun) await new Promise(setImmediate);
  await b.ask('remove', { id });
  starting.resolve();
  assert.equal(await opening, 'error.conversationGone');
  assert.deepEqual([terminalsOf(b.s)?.holds(id), shell.ended], [false, true]);
});

test('a shell exit keeps the job open through the last tree query', async () => {
  const { pty } = program();
  let closed = false;
  pty.close = () => void (closed = true);
  pty.tree.finish = async () => {
    await pty.exited;
    return !closed;
  };
  const registry = terminalRegistry({ clock: testClock(), tell: () => {} }, nativeBackend({ native: { openPty: async () => pty } } as unknown as Services));
  await registry.open('a', { program: 'sh', args: [], cwd: '.', cols: 80, rows: 24 }, 'sh');
  await registry.close('a');
  assert.equal(closed, true);
  assert.equal(registry.isOpen('a'), false);
});

test('a shell that floods is made to wait for the screen, and every byte arrives in order', async () => {
  const shell = program();
  const output = shell.pty.output as unknown as PassThrough;
  const clock = testClock();
  const told: AppEvent[] = [];
  const registry = terminalRegistry({ clock, tell: (event) => void told.push(event) }, nativeBackend({ native: { openPty: async () => shell.pty } } as unknown as Services));
  await registry.open('a', { program: 'sh', args: [], cwd: '/p', cols: 80, rows: 24 }, 'sh');
  const piece = (n: number): string => String.fromCharCode(97 + (n % 26)).repeat(64 * 1024);
  for (let n = 0; n < 40; n += 1) output.write(piece(n));
  await settled();
  assert.equal(output.isPaused(), true, 'the shell only waits');
  const heard = (): string => told.map((e) => (e.type === 'terminal' ? e.data : '')).join('');
  const all = Array.from({ length: 40 }, (_, n) => piece(n)).join('');
  for (let turn = 0; turn < 100 && heard().length < all.length; turn += 1) {
    clock.tick(16);
    await settled();
  }
  assert.equal(heard() === all, true, `nothing lost or reordered: ${heard().length} of ${all.length}`);
  assert.equal(output.isPaused(), false);
});
