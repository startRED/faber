// The app and the terminal of a conversation: they end with its project and with it, and its copy stays whole while they run.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import type { ModuleFactory, Services } from '../../../src/contract/ports.ts';
import { appsOf, buildApps } from '../../../src/engine/apps.ts';
import { given } from '../../../src/engine/copies/needs.ts';
import { terminals, terminalsOf } from '../../../src/engine/terminals.ts';
import * as native from '../../../src/native/index.ts';
import type { NativeChild, NativePty } from '../../../src/native/types.ts';
import { projectsBench, refusal } from './support/projects.ts';

/** A program gone when its tree is ended, unless it is `stubborn`. */
const program = () => {
  const exit = Promise.withResolvers<number>();
  const me = { stubborn: false, ended: false };
  const tree = { terminate: () => void (me.stubborn || ((me.ended = true), exit.resolve(0))), finish: async () => me.ended };
  const [stdout, stderr] = [new PassThrough(), new PassThrough()];
  return Object.assign(me, {
    child: { pid: 1, stdin: new PassThrough(), stdout, stderr, exited: exit.promise, kill: () => {}, close: () => {}, tree } as unknown as NativeChild,
    pty: { input: new PassThrough(), output: new PassThrough(), exited: exit.promise, resize: () => {}, close: () => {}, tree } as unknown as NativePty,
  });
};
type Program = ReturnType<typeof program>;

const bench = async () => {
  const started: Program[] = [];
  const make = (): Program => (started.push(program()), started.at(-1)!);
  const checked = { folder: '', idle: true, game: false };
  const verifier = { activeIn: (folder: string) => folder === checked.folder, idle: () => checked.idle, gameInFront: async () => checked.game };
  const apps = buildApps({ npm: () => ({ command: 'node', prefix: [] }), spawn: async () => make().child, budget: () => ({ env: {}, release: () => {} }) });
  const b = await projectsBench({
    leaves: [apps, terminals],
    more: {
      checks: (() => ({ port: { verifier } })) as unknown as ModuleFactory<'checks'>,
      routing: (() => ({ port: { mayWorkAlone: () => true } })) as unknown as ModuleFactory<'routing'>,
    },
    around: { native: { ...native, openPty: async () => make().pty } as unknown as Services['native'] },
  });
  await b.engine.start();
  const project = async (name: string): Promise<{ project: string; conversation: string; app: Program; shell: Program }> => {
    const { id } = await b.projects.openFolder(b.folder(name, { 'package.json': '{"scripts":{"dev":"vite"}}' }));
    const conversation = b.s.conversations.create({ area: 'project', projectId: id, title: name }).id;
    await b.s.conversations.saved(conversation);
    const view = await b.ask('run_app_start', { id: conversation });
    await b.ask('run_app_confirm', { id: conversation, seen: view.phase === 'confirm' ? view.seen : assert.fail(view.phase) });
    const app = started.at(-1)!;
    await b.ask('terminal_open', { id: conversation, cols: 80, rows: 24 });
    return { project: id, conversation, app, shell: started.at(-1)! };
  };
  return { ...b, checked, project };
};
const settled = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};

test('a project taken out of the list takes its app and its terminals, and no other\'s', async () => {
  const b = await bench();
  const [one, other] = [await b.project('one'), await b.project('other')];
  one.app.stubborn = true;
  const refused = refusal(b.ask('remove_project', { id: one.project }));
  await settled();
  b.clock.tick(300);
  assert.equal(await refused, 'reason.runApp.stopFailed');
  assert.deepEqual([one.shell.ended, b.projects.get(one.project)?.id], [false, one.project], 'a removal that failed ends no terminal');
  one.app.stubborn = false;
  await b.ask('run_app_stop', { id: one.conversation });
  await settled();
  await b.ask('remove_project', { id: one.project });
  assert.deepEqual([one.app.ended, one.shell.ended, other.app.ended, other.shell.ended], [true, true, false, false]);
  assert.equal(await b.ask('terminal_status', { id: one.conversation }), false);
  assert.equal(await b.ask('terminal_status', { id: other.conversation }), true);
});

test('a conversation whose app will not end is not deleted, and one whose app ends takes it along', async () => {
  const b = await bench();
  const { conversation, app, shell } = await b.project('one');
  app.stubborn = true;
  const refused = refusal(b.ask('remove', { id: conversation }));
  await settled();
  b.clock.tick(300);
  assert.equal(await refused, 'reason.runApp.stopFailed');
  assert.ok(b.s.conversations.get(conversation));
  app.stubborn = false;
  await b.ask('run_app_stop', { id: conversation });
  await settled();
  await b.ask('remove', { id: conversation });
  assert.deepEqual([app.ended, shell.ended, b.s.conversations.get(conversation)], [true, true, undefined]);
});

test('a folder is in use while an app, a terminal or a check is there, and only then', async () => {
  const b = await bench();
  const { conversation, app } = await b.project('one');
  const { inUse, quiet, playing } = given(b.s);
  assert.ok(inUse && quiet && playing);
  const used = (): boolean => inUse(conversation, 'F:\\a copy');
  assert.equal(used(), true);
  await b.ask('terminal_close', { id: conversation });
  assert.equal(used(), true, 'its app still runs');
  await b.ask('run_app_stop', { id: conversation });
  await settled();
  assert.deepEqual([app.ended, appsOf(b.s)?.active(conversation), terminalsOf(b.s)?.holds(conversation)], [true, false, false]);
  assert.equal(used(), false);
  b.checked.folder = 'F:\\a copy';
  assert.equal(used(), true);
  assert.deepEqual([quiet(), await playing()], [true, false]);
  Object.assign(b.checked, { idle: false, game: true });
  assert.deepEqual([quiet(), await playing()], [false, true]);
});
