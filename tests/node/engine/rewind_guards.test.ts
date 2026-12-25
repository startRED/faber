// Who may be writing in a folder, and what waits for them: a restore, a move to a project, a line handed to a turn.
import type { RewindMode } from '../../../src/shared/projects.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { changesWith } from '../../../src/engine/changes.ts';
import type { RewindPort } from '../../../src/engine/rewind.ts';
import type { HistoryCalls } from '../../../src/engine/rewind/calls.ts';
import { type HistoryThread, type OpenHistory, openHistory } from '../../../src/engine/rewind/history.ts';
import { newId } from '../../../src/lib/ids.ts';
import { Listing, newFolder } from '../projects/rewind/support.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { overlap } from '../../../src/engine/rewind/places.ts';
import { writersOf } from '../../../src/engine/rewind/writers.ts';
import type { RewindPoint } from '../../../src/shared/model.ts';
import type { RewindPreview, RewindResult } from '../../../src/shared/projects.ts';

/** The real thread, with a step of the test around each call. */
const around = (step: (name: string, run: () => Promise<unknown>) => Promise<unknown>): OpenHistory => async (options) => {
  const thread = await openHistory(options);
  const call = (name: keyof HistoryCalls, ...args: never[]): Promise<unknown> => step(name, () => (thread.call as (...all: unknown[]) => Promise<unknown>)(name, ...args));
  return { ...thread, call: call as HistoryThread['call'] };
};
const desks = new Set<Desk>();
// Its history keeps the folder open.
afterEach(async () => {
  await Promise.all([...desks].map((desk) => desk.engine.stop()));
  desks.clear();
});

interface Bench extends Desk {
  readonly git: Listing;
  readonly port: RewindPort;
  write(name: string, text: string): void;
  read(name: string): string | null;
  /** The point of the last message the person sent. */
  point(id: string): RewindPoint | undefined;
  sealed(id: string): Promise<void>;
  preview(id: string, messageId: string, mode?: RewindMode): Promise<RewindPreview>;
  restore(id: string, messageId: string, mode?: RewindMode, savedVersions?: string[]): Promise<RewindResult>;
  /** One turn that leaves this text in `a.txt`. */
  turn(id: string, text: string): Promise<string>;
}
const bench = async (options: Partial<DeskOptions> & { readonly open?: OpenHistory; readonly noGit?: boolean } = {}): Promise<Bench> => {
  const git = new Listing();
  git.names = ['a.txt'];
  const changes: ModuleFactory<'changes'> = (s) => changesWith(options.open)(Object.create(s, { git: { value: { ...git.executor, missing: () => options.noGit ?? false } } }));
  const desk = await openDesk({ folder: newFolder('desk'), ...options, replaced: { changes, ...options.replaced } });
  desks.add(desk);
  const path = (name: string): string => join(desk.project, name);
  const asked = (id: string) => desk.s.conversations.get(id)?.messages.findLast((m) => m.role === 'user');
  const made: Bench = Object.assign(desk, {
    git,
    port: desk.s.changes as RewindPort,
    write: (name: string, text: string) => writeFileSync(path(name), text),
    read: (name: string) => (existsSync(path(name)) ? readFileSync(path(name), 'utf8') : null),
    point: (id: string) => asked(id)?.rewind,
    sealed: (id: string) => until(() => asked(id)?.rewind?.sealed),
    preview: (conversationId: string, messageId: string, mode: RewindMode = 'both') => desk.call('rewind_preview', { request: { conversationId, messageId, mode, savedVersions: [] } }) as Promise<RewindPreview>,
    restore: (conversationId: string, messageId: string, mode: RewindMode = 'both', savedVersions: string[] = []) => desk.call('rewind_restore', { request: { conversationId, messageId, mode, savedVersions } }) as Promise<RewindResult>,
    async turn(id: string, text: string) {
      if (!desk.s.turns.current(id)) await desk.s.turns.sendByItself(id, 'More work.', { why: 'wake.asked' });
      await until(() => desk.live.has(id) && desk.s.turns.current(id)?.sid);
      writeFileSync(path('a.txt'), text);
      desk.done(id);
      await made.sealed(id);
      return asked(id)?.id as string;
    },
  });
  return made;
};
/** The conversation's session, once its CLI has started. */
const sidOf = (desk: Bench, id: string): number => {
  const live = desk.live.get(id);
  assert.ok(live);
  desk.live.set(id, { ...live, model: 'model' });
  return live.sid;
};
/** `writersOf` over conversations in memory only. */
const writers = (loaded: readonly string[]) => {
  const conversations = loaded.map((id) => ({ id, area: 'project', projectId: 'removed', messages: [] }));
  return writersOf({
    sessions: { live: () => undefined }, turns: { current: () => undefined }, helpers: { running: () => [] }, checks: { running: () => false },
    projects: { get: () => undefined },
    conversations: { get: (id: string) => conversations.find((c) => c.id === id), loaded: () => conversations, folder: async () => Promise.reject(new Error('its project is gone')) },
  } as never, () => false);
};

test('folders overlap with what is inside them, and not with a folder whose name only begins the same', () => {
  assert.equal(overlap('/work/a', '/work/a/nested'), true);
  assert.equal(overlap('/work/a/nested', '/work/a'), true);
  assert.equal(overlap('/work/a', '/work/another'), false);
});

test('a session that replaced another cannot say that the earlier one stopped writing', () => {
  const all = writers(['c']);
  const running = () => all.running('/work')[0];
  all.reported('c', 1, ['native-command:old'], true);
  all.reported('c', 2, ['turn:new'], false);
  all.reported('c', 2, [], false);
  assert.deepEqual([running()?.writers, running()?.unknown], [['native-command:old'], true]);
  all.reported('c', 2, ['native-command:new'], true);
  all.reported('c', 1, [], false);
  assert.deepEqual(running()?.writers, ['native-command:new']);
  all.reported('c', 2, [], false);
  assert.equal(running(), undefined);
});

test('a loaded conversation of a removed project is no writer unless something really runs', async () => {
  const all = writers(['old']);
  await all.located(() => {});
  assert.deepEqual(all.running('/other'), []);
  all.reported('old', 1, [], true);
  assert.deepEqual(all.running('/other').map((r) => [r.conversationId, r.unknown]), [['old', true]]);
  all.reported('old', 1, [], false);
  assert.deepEqual(all.running('/other'), []);
});

test('a chat whose writers are not confirmed gone does not move to a project, and another chat of the folder does', async () => {
  const desk = await bench();
  const chats = [desk.s.conversations.create({ area: 'chat', title: 'One', choice: { vendor: 'claude' } }).id, desk.s.conversations.create({ area: 'chat', title: 'Two', choice: { vendor: 'claude' } }).id];
  const [id, other] = chats as [string, string];
  for (const chat of chats) desk.s.conversations.append(chat, [{ id: newId(), role: 'user', text: 'Hi', at: 1 }]);
  desk.port.writers(id, 1, [], true);
  const move = (chat: string) => keyOf(desk.call('move_to_project', { id: chat, projectId: 'p' }));
  const before = structuredClone(desk.s.conversations.get(id));
  assert.equal(await move(id), 'error.moveChat.busy');
  assert.deepEqual(desk.s.conversations.get(id), before);
  // Past the guard the desk's store cannot finish a move: any other answer means it was let through.
  assert.notEqual(await move(other), 'error.moveChat.busy', 'only the owning chat is busy');
  desk.port.writers(id, 1, [], false);
  assert.notEqual(await move(id), 'error.moveChat.busy');
});

test('a chat is not moved to a project while a restore has its folder', async () => {
  const gate = Promise.withResolvers<void>();
  let held = false;
  const desk = await bench({
    open: around(async (name, run) => {
      if (name === 'restore') {
        held = true;
        await gate.promise;
      }
      return run();
    }),
  });
  desk.git.names = [];
  const { id } = desk.s.conversations.create({ id: newId(), area: 'chat', title: 'Chat', choice: { vendor: 'claude' } });
  const message = await (async () => {
    await desk.s.turns.sendByItself(id, 'Change it.', { why: 'wake.asked' });
    await until(() => desk.live.has(id) && desk.s.turns.current(id)?.sid);
    desk.done(id);
    await desk.sealed(id);
    return desk.s.conversations.get(id)!.messages[0]!.id;
  })();
  const restoring = desk.restore(id, message);
  await until(() => held);
  const before = structuredClone(desk.s.conversations.get(id));
  assert.equal(await keyOf(desk.call('move_to_project', { id, projectId: 'p' })), 'error.rewind.busy');
  assert.deepEqual(desk.s.conversations.get(id), before);
  gate.resolve();
  await restoring;
});

test('a line for a turn under way goes out with the files marked as not saved when they cannot be, and keeps its reply’s name', async () => {
  const desk = await bench({ noGit: true });
  const { id } = await desk.working('chat');
  await until(() => desk.s.turns.current(id)?.sid);
  Object.assign(desk.live.get(id)!, { effort: 'medium' });
  await desk.s.turns.send({ area: 'chat', conversationId: id, text: 'Keep this input', images: [], files: [], choice: { vendor: 'claude' } } as never);
  desk.says(id, { type: 'mainIdle' } as never);
  await until(() => desk.commands.some(({ command }) => command.kind === 'steer'));
  const queued = desk.s.conversations.get(id)!.queued![0]!;
  const reserved = desk.port.steered(queued.id) as RewindPoint;
  assert.deepEqual([queued.text, reserved.messageId, reserved.coverage.unavailable, reserved.coverage.incomplete], ['Keep this input', queued.id, true, true]);
  desk.says(id, { type: 'injected', tag: queued.id } as never);
  const [, , question, reply] = desk.s.conversations.get(id)!.messages;
  assert.deepEqual([question?.text, question?.rewind?.turnId, reply?.id], ['Keep this input', reserved.turnId, reserved.turnId]);
});
