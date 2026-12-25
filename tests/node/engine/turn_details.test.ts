// What a full read of the first engine found a turn did otherwise here (`handle`, `enqueue`, `listed`, `settle_facts`).
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { type DeskOptions, keyOf, openDesk, settled } from './support/desk.ts';

const deskOf = async (t: TestContext, options: Partial<DeskOptions> = {}) => {
  const folder = await mkdtemp(join(process.env['FABER_TEST_TMP'] ?? tmpdir(), 'details-'));
  const desk = await openDesk({ folder, ...options });
  t.after(async () => {
    await desk.engine.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  return desk;
};
const asks = (text: string, conversationId: string): SendRequest => ({ area: 'chat', text, conversationId, images: [], files: [], choice: { vendor: 'claude' } }) as SendRequest;
const step = (id: string, name: string, input: object, parent?: string): EngineEvent => ({ type: 'tool', id, name, input, ...(parent ? { parent } : {}) });
const result = (id: string, ok = true, text = 'ok'): EngineEvent => ({ type: 'toolResult', id, ok, declined: false, text, parts: [] });

test('a conversation that left a command running is not at work in the list, one that waits for its command is', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  // Kept in the list for a second: the clock moves on.
  const state = (): string | undefined => (desk.clock.tick(1000), desk.s.conversations.listed().find((row) => row.id === id)?.state);
  assert.equal(state(), 'working');
  desk.says(id, { type: 'text', text: 'It runs.' });
  desk.done(id);
  await settled();
  const rests = state();
  assert.notEqual(rests, 'working');
  desk.around.work.set(id, { commands: 1 } as never);
  assert.deepEqual([desk.s.turns.busy(id), state()], [true, rests], 'the process stays, and the row does not say it works');
  Object.assign(desk.s.waits, { waitingCommand: () => 'command' });
  assert.equal(state(), 'working');
});

test('what a subagent changed and checked counts its steps after a message joined the turn', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('project');
  Object.assign(desk.s.sessions.live(id) ?? {}, { effort: desk.s.conversations.get(id)?.choice?.effort });
  desk.says(id, step('agent', 'Task', { description: 'x', prompt: 'x' }));
  desk.says(id, step('one', 'Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }, 'agent'));
  desk.says(id, result('one'));
  await desk.s.turns.send({ ...asks('And this.', id), area: 'project', projectId: 'p' });
  desk.says(id, { type: 'toolDetached', id: 'agent' });
  await settled();
  const tag = desk.commands.flatMap(({ command }) => (command.kind === 'steer' ? [command.tag] : []))[0];
  assert.ok(tag !== undefined, 'the message joined the turn');
  const first = desk.lastOf(id).id;
  desk.says(id, { type: 'injected', tag } as EngineEvent);
  assert.notEqual(desk.lastOf(id).id, first, 'a new reply goes on');
  desk.says(id, step('two', 'Edit', { file_path: 'b.ts', old_string: 'a', new_string: 'b' }, 'agent'));
  desk.says(id, result('two'));
  desk.says(id, step('check', 'Bash', { command: 'npm test' }, 'agent'));
  desk.says(id, result('check', false, 'Exit code 1'));
  desk.says(id, result('agent'));
  const facts = desk.s.conversations.get(id)?.messages.flatMap((m) => m.tools ?? []).find((tool) => tool.id === 'agent')?.facts;
  assert.deepEqual([facts?.edited, facts?.checks, facts?.failed], [['a.ts', 'b.ts'], 1, 1]);
});

test('the end of a step, of a helper and of a call the CLI let go of move the reply, and end what it said of an overload', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working('project');
  desk.says(id, step('a', 'Read', { file_path: 'a.txt' }));
  desk.says(id, step('b', 'Read', { file_path: 'b.txt' }));
  for (const event of [result('a'), { type: 'toolDetached', id: 'b' }, { type: 'helperDone', id: 'b', ok: true, text: 'Done.' }] as EngineEvent[]) {
    desk.clock.tick(700);
    desk.s.conversations.message(id, desk.lastOf(id).id, (m) => void (m.overloadRetry = { attempt: 1 } as never));
    desk.says(id, event);
    assert.deepEqual([desk.lastOf(id).movedAt, desk.lastOf(id).overloadRetry], [desk.s.clock.now(), undefined], event.type);
  }
});

test('a message that waits brings its archived conversation back in the same save, and one that is not saved leaves it', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  desk.s.conversations.edit(id, 'conversations', (c) => void Object.assign(c, { archivedAt: 5, updatedAt: 7 }));
  desk.failing.saves = true;
  assert.equal(await keyOf(desk.s.turns.send(asks('Lost.', id))), 'error.chat.saveFailed');
  const kept = desk.s.conversations.get(id);
  assert.deepEqual([kept?.archivedAt, kept?.updatedAt, kept?.queued ?? []], [5, 7, []]);
  desk.failing.saves = false;
  await desk.s.turns.sendByItself(id, 'A report.', { why: 'wake.childDone' });
  assert.equal(desk.s.conversations.get(id)?.archivedAt, 5, 'what Faber wrote leaves it put away');
  await desk.s.turns.send(asks('Later.', id));
  assert.deepEqual([desk.disk.get(id)?.archivedAt, desk.disk.get(id)?.queued?.map((q) => q.text)], [undefined, ['A report.', 'Later.']]);
});

test('Stop ends a wait whole, also one that could not be saved', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  desk.s.conversations.edit(id, 'waits', (c) => void (c.waitingOn = { ids: ['child'], note: 'x', since: 1, until: 9e12, problem: 'error.store.full', storageBlocked: true } as never));
  await desk.call('interrupt', { id });
  const { waitingOn } = desk.s.conversations.get(id) ?? {};
  assert.deepEqual([waitingOn?.problem, waitingOn && 'storageBlocked' in waitingOn], ['reason.wait.stopped', false]);
});

for (const where of ['its files are looked through', 'its CLI starts'] as const) {
  test(`a Stop while ${where} ends the reply at once: its words never go out, and the next message is answered`, async (t) => {
    const desk = await deskOf(t);
    const gate = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    const held = <A extends unknown[], R>(work: (...args: A) => R | Promise<R>): ((...args: A) => Promise<R>) => {
      let first = true;
      return async (...args) => {
        if (first) {
          first = false;
          reached.resolve();
          await gate.promise;
        }
        return await work(...args);
      };
    };
    const { changes, sessions } = desk.s;
    let starts = 0;
    const start = sessions.start.bind(sessions);
    const counted: typeof start = (...args) => (starts++, start(...args));
    Object.assign(sessions, { start: where === 'its CLI starts' ? held(counted) : counted });
    if (where !== 'its CLI starts') Object.assign(changes, { capture: held(changes.capture.bind(changes)) });
    const send = (text: string, conversationId?: string): Promise<string> => {
      const { conversationId: _, ...req } = asks(text, '');
      return desk.call('send', { req: conversationId === undefined ? req : asks(text, conversationId), access: null } as never) as Promise<string>;
    };
    const words = (): string[] => desk.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : []));
    const id = await send('Write an essay');
    await reached.promise;
    await desk.call('interrupt', { id });
    assert.deepEqual([desk.lastOf(id).status, desk.s.turns.busy(id)], ['stopped', false]);
    // The next one is sent while the stopped start is still under way.
    await send('Say pong', id);
    gate.resolve();
    // The second send may already be visible while the released start still waits for its microtask.
    await settled();
    for (const until = Date.now() + 10_000; Date.now() < until && !words().some((text) => text.endsWith('Say pong')); ) await settled();
    // The next one may have gone out already while the stopped start was held: that one goes on now.
    await settled();
    assert.equal(starts, where === 'its CLI starts' ? 2 : 1, 'no process is opened for a reply stopped before it');
    // What was stopped goes along with the next one as history only.
    assert.deepEqual([words().filter((text) => text.endsWith('Write an essay')).length, words().filter((text) => text.endsWith('Say pong')).length], [0, 1]);
    assert.deepEqual([desk.lastOf(id).status, desk.s.turns.busy(id)], ['streaming', true], 'the stopped start ends nothing of the next turn');
    desk.says(id, { type: 'text', text: 'pong' });
    desk.done(id);
    await settled();
    const kept = desk.s.conversations.get(id)?.messages.map((m) => [m.status ?? m.role, m.text]);
    assert.deepEqual([kept, desk.s.turns.busy(id)], [[['user', 'Write an essay'], ['stopped', ''], ['user', 'Say pong'], ['done', 'pong']], false]);
  });
}

test('a cache is said to be warm only from a start the CLI told', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  desk.says(id, { type: 'cacheWarm', secs: 300 });
  assert.equal(desk.lastOf(id).cacheWarmUntil, undefined);
  desk.says(id, { type: 'cacheWarm', secs: 300, startedMs: 1000 });
  assert.equal(desk.lastOf(id).cacheWarmUntil, 296_000);
});

test('what a module still changes in a conversation while Faber closes is saved', async (t) => {
  const desk = await deskOf(t);
  const { id } = await desk.working();
  // The texts given to the CLI are still being written: the reply lists them once they are on the disk.
  assert.equal(desk.lastOf(id).sent, undefined);
  desk.says(id, { type: 'text', text: 'Half' });
  await desk.engine.stop();
  const reply = desk.disk.get(id)?.messages.at(-1);
  assert.deepEqual([reply?.text, reply?.closed, (reply?.sent?.length ?? 0) > 0], ['Half', true, true]);
});

test('what is saved last waits for every module that stops, also when one of them fails', async () => {
  const told: string[] = [];
  const slow = Promise.withResolvers<void>();
  const module = (name: string, stop: () => Promise<void>) => (() => ({ port: {}, stop: async () => (told.push(`${name} stops`), await stop(), void told.push(`${name} stopped`)), last: async () => void told.push(`${name} last`) })) as never;
  const engine = buildModules({}, { conversations: module('conversations', async () => {}), turns: module('turns', () => slow.promise), goals: module('goals', () => Promise.reject(new Error('goals broke'))) });
  const stopping = engine.stop();
  stopping.catch(() => {});
  await settled();
  assert.deepEqual(told.toSorted(), ['conversations stopped', 'conversations stops', 'goals stops', 'turns stops']);
  slow.resolve();
  await assert.rejects(stopping, /goals broke/);
  assert.deepEqual(told.slice(-4), ['turns stopped', 'conversations last', 'turns last', 'goals last']);
});

test('the screen hears that its message was taken before the files are looked through, and what fails later stands in the reply', async (t) => {
  const desk = await deskOf(t);
  const looked = Promise.withResolvers<void>();
  Object.assign(desk.s.changes, { capture: () => looked.promise });
  Object.assign(desk.s.sessions, { start: async () => Promise.reject(new Fail('error.notConnected')) });
  const send = desk.engine.handlers.send as NonNullable<typeof desk.engine.handlers.send>;
  const { conversationId: _, ...req } = asks('Why?', '');
  const id = (await send({ req, access: null } as never, { outside: false, checkRevoked: () => {} } as never)) as string;
  assert.deepEqual([desk.lastOf(id).status, desk.s.turns.busy(id)], ['streaming', true]);
  looked.resolve();
  await settled();
  assert.deepEqual([desk.lastOf(id).status, desk.lastOf(id).error, desk.s.turns.busy(id)], ['error', 'error.notConnected', false]);
});

test('a question handed over as Faber was killed goes along with the next one, unless its reply had begun', async (t) => {
  for (const [text, along] of [['', true], ['Because', false]] as const) {
    const id = 'closed';
    const cut = { id, title: 'Sky', area: 'chat', choice: { vendor: 'claude', effort: 'medium' }, createdAt: 1, updatedAt: 2, sessions: { claude: 'its-session' }, messages: [
      { id: 'q', role: 'user', text: 'Why is the sky blue?', at: 1 },
      { id: 'r', role: 'assistant', text, at: 1, vendor: 'claude', status: 'stopped', closed: true, sent: [{ kind: 'text', text: 'x' }] },
    ] } as unknown as Conversation;
    const desk = await deskOf(t, { disk: new Map([[id, cut]]) });
    await desk.s.turns.send(asks('Go on.', id));
    await settled();
    const sent = desk.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : [])).at(-1) ?? '';
    assert.ok(sent.endsWith('Go on.'));
    assert.equal(/may not have reached you:\s+[^]*Why is the sky blue\?/.test(sent), along, sent);
  }
});

test('the screen is answered before the copy of a project is made, and a start that was stopped never answers for the next message', async (t) => {
  const desk = await deskOf(t);
  const copied = Promise.withResolvers<void>();
  Object.assign(desk.s.copies, { ready: () => copied.promise });
  const send = desk.engine.handlers.send as NonNullable<typeof desk.engine.handlers.send>;
  const says = (text: string, conversationId?: string): Promise<string> => {
    const { conversationId: _, ...req } = asks(text, '');
    return send({ req: { ...req, area: 'project', projectId: 'p', ...(conversationId ? { conversationId } : {}) }, access: null } as never, { outside: false, checkRevoked: () => {} } as never) as Promise<string>;
  };
  let answered = false;
  void says('First').then(() => void (answered = true));
  await settled();
  const early = answered;
  const id = [...desk.s.conversations.loaded()][0]?.id ?? '';
  assert.equal(desk.lastOf(id).status, 'streaming');
  await desk.call('interrupt', { id });
  await settled();
  // The stopped start goes on while the next message is still being saved, which then fails.
  const [saving, saved] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  Object.assign(desk.s.conversations, { appendSaved: () => (saving.resolve(), saved.promise) });
  const second = keyOf(says('Second', id));
  await saving.promise;
  copied.resolve();
  await settled();
  saved.reject(new Fail('error.chat.saveFailed'));
  assert.equal(await second, 'error.chat.saveFailed');
  assert.ok(early);
});
