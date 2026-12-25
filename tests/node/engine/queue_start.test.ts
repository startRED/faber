// What happens to a message while something else is waited for: its save, the look at its project's folder, its start.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { snap } from '../../../src/core/budget.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { Conversation, Vendor } from '../../../src/shared/model.ts';
import { type Desk, keyOf, openDesk, settled } from './support/desk.ts';

const desk = async (t: TestContext, vendor: Vendor = 'claude'): Promise<Desk> => {
  const folder = mkdtempSync(join(tmpdir(), 'queue-start-'));
  const d = await openDesk({ folder, vendor });
  t.after(async () => {
    await d.engine.stop();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  return d;
};
const send = (d: Desk, id: string, text: string): Promise<string> => {
  const c = d.s.conversations.get(id);
  return keyOf(d.s.turns.send({ conversationId: id, area: c?.area, projectId: c?.projectId, text, images: [], files: [], choice: { vendor: c?.choice?.vendor } } as never));
};
const queued = (d: Desk, id: string) => d.s.conversations.get(id)?.queued ?? [];
/** What agents were given, in order. */
const given = (d: Desk): string[] => d.commands.flatMap(({ command }) => (command.kind === 'send' || command.kind === 'steer' ? [command.turn.text] : []));
const gate = () => {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  return { promise, open: resolve, fail: reject };
};
/** A project's reply runs, `waits` is queued behind it, and the look at the folder holds the start of that one. */
const looking = async (d: Desk) => {
  const { id } = await d.working('project');
  assert.equal(await send(d, id, 'waits'), 'ok');
  const look = gate();
  const folder = d.s.projects.folder;
  Object.assign(d.s.projects, { folder: async (project: string) => (await look.promise, folder(project)) });
  d.done(id);
  await settled();
  assert.deepEqual(given(d).length, 1, 'its folder is looked at first');
  return { id, look, turn: queued(d, id)[0]?.id ?? '' };
};

test('Stop while the folder of a queued message is looked at keeps the message in the queue, on the disk too', async (t) => {
  const d = await desk(t);
  const { id, look } = await looking(d);
  await d.s.conversations.saved(id);
  assert.deepEqual(d.disk.get(id)?.queued?.map((q) => q.text), ['waits'], 'closing Faber now loses nothing');
  await d.call('interrupt', { id });
  look.open();
  await settled();
  assert.deepEqual([given(d).length, queued(d, id).map((q) => [q.text, q.held]), d.s.turns.busy(id)], [1, [['waits', true]], false]);
  await d.call('send_queued', { id, turnId: queued(d, id)[0]?.id ?? '', cut: false });
  await settled();
  assert.deepEqual([given(d).length, queued(d, id).length, d.s.conversations.get(id)?.messages.filter((m) => m.text === 'waits').length], [2, 0, 1]);
  assert.equal(d.s.conversations.get(id)?.messages.findLast((m) => m.text === 'waits')?.attachments, undefined, 'Rust writes no empty list on one that waited');
});

test('a queued message removed or rewritten while its folder is looked at is not sent, or goes out as it is now', async (t) => {
  for (const change of ['removed', 'rewritten']) {
    const d = await desk(t);
    const { id, look, turn } = await looking(d);
    if (change === 'removed') await d.call('remove_queued', { id, turnId: turn });
    else await d.call('edit_queued', { id, turnId: turn, text: 'as it is now' });
    look.open();
    await settled();
    assert.deepEqual([given(d).slice(1).map((words) => words.includes('as it is now')), queued(d, id)], [change === 'removed' ? [] : [true], []], change);
  }
});

test('words the person changed in the queue reach the running reply only once they are on the disk', async (t) => {
  const d = await desk(t);
  const { id } = await d.working('project');
  await send(d, id, 'as it was');
  const turnId = queued(d, id)[0]?.id ?? '';
  await d.s.conversations.saved(id);
  d.failing.saves = true;
  await d.call('edit_queued', { id, turnId, text: 'as it is now' });
  const steps: unknown[] = [];
  // A step ends, twice: the disk refuses both times.
  for (let step = 0; step < 2; step++) {
    d.says(id, { type: 'mainIdle' } as never);
    await settled();
    steps.push([given(d).length, queued(d, id).map((q) => [q.text, q.sending ?? false])]);
  }
  d.failing.saves = false;
  assert.deepEqual(steps, Array(2).fill([1, [['as it is now', false]]]));
  d.says(id, { type: 'mainIdle' } as never);
  assert.equal(given(d).length, 1, 'not before the save ended');
  await settled();
  assert.deepEqual([given(d).length, given(d)[1]?.includes('as it is now'), d.disk.get(id)?.queued?.map((q) => q.text)], [2, true, ['as it is now']]);
});

test('a project paused while the folder is looked at keeps the message, and Send now in a paused project uses nothing up', async (t) => {
  const d = await desk(t);
  const { id, look, turn } = await looking(d);
  await d.s.projects.edit('p', (p) => ({ ...p, paused: true }));
  look.open();
  await settled();
  assert.deepEqual([given(d).length, queued(d, id).map((q) => q.text)], [1, ['waits']]);
  const before = d.s.conversations.get(id)?.messages.length;
  assert.equal(await keyOf(d.call('send_queued', { id, turnId: turn, cut: false })), 'reason.project.paused');
  assert.deepEqual([queued(d, id).map((q) => q.text), d.s.conversations.get(id)?.messages.length], [['waits'], before]);
  // Nor does it go into a reply that still runs.
  const other = await desk(t);
  const { id: runs } = await other.working('project');
  await send(other, runs, 'waits');
  await other.s.projects.edit('p', (p) => ({ ...p, paused: true }));
  assert.equal(await keyOf(other.call('send_queued', { id: runs, turnId: queued(other, runs)[0]?.id ?? '', cut: false })), 'reason.project.paused');
  assert.equal(given(other).length, 1);
});

test('an account that runs out while the agent starts is not spent on', async (t) => {
  const d = await desk(t);
  const { start } = d.s.sessions;
  Object.assign(d.s.sessions, {
    start: async (...asked: Parameters<typeof start>) => {
      const started = await start(...asked);
      d.around.snaps.claude = snap({ billing: 'usageBilled' });
      return started;
    },
  });
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } });
  assert.equal(await send(d, id, 'hello'), 'error.billedPerUse');
  assert.deepEqual([given(d), d.lastOf(id).status, d.lastOf(id).error], [[], 'error', 'error.billedPerUse']);
});

test('Antigravity that ends its process for a Stop was stopped, and did not fail', async (t) => {
  const d = await desk(t, 'gemini');
  const { id } = await d.working();
  await d.call('interrupt', { id });
  d.says(id, { type: 'error', message: 'reason.interrupted', fatal: true });
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).error], ['stopped', undefined]);
  // Nobody stopped this one.
  const other = await d.working();
  d.says(other.id, { type: 'error', message: 'reason.interrupted', fatal: true });
  assert.equal(d.lastOf(other.id).status, 'error');
});

/** The next writes of a conversation wait for the test. */
const slowDisk = (d: Desk) => {
  const wait = gate();
  const { write } = d.s.store.conversations as unknown as { write: (c: Conversation) => Promise<void> };
  Object.assign(d.s.store.conversations, { write: async (c: Conversation) => (await wait.promise, write(c)) });
  const back = (): void => void Object.assign(d.s.store.conversations, { write });
  return {
    ends: () => (back(), wait.open()),
    fails: () => (back(), wait.fail(new Fail('error.chat.saveFailed'))),
  };
};

test('a message is handed to the running agent only once it is saved', async (t) => {
  for (const kept of [true, false]) {
    const d = await desk(t);
    const { id } = await d.working();
    await d.s.conversations.saved(id);
    d.says(id, { type: 'tool', id: 'step', name: 'Bash', input: {} });
    const disk = slowDisk(d);
    const sent = send(d, id, 'also this');
    await settled();
    d.says(id, { type: 'toolResult', id: 'step', ok: true, declined: false, text: '', parts: [] });
    await settled();
    assert.equal(given(d).length, 1, 'nobody has it before the person knows it was kept');
    if (kept) disk.ends();
    else disk.fails();
    assert.equal(await sent, kept ? 'ok' : 'error.chat.saveFailed');
    await settled();
    assert.deepEqual([given(d).length, queued(d, id).length], kept ? [2, 1] : [1, 0], 'the step ended meanwhile: it joins at the end of the save');
  }
});

test('a message behind a first one that could not be saved still goes out', async (t) => {
  const d = await desk(t);
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } });
  const disk = slowDisk(d);
  const first = send(d, id, 'first');
  await settled();
  const second = send(d, id, 'second');
  await settled();
  // Only the write under way fails.
  disk.fails();
  assert.equal(await first, 'error.chat.saveFailed');
  await second;
  await settled();
  assert.deepEqual([given(d).map((words) => words.includes('second')), queued(d, id)], [[true], []]);
});

test('a request the agent read is not said to have been missed', async (t) => {
  for (const how of ['it was thinking', 'the line joined the running reply']) {
    const d = await desk(t);
    // Nothing on the disk says what a temporary chat was given.
    const { id } = await d.working('chat', { temporary: true });
    if (how === 'it was thinking') d.says(id, { type: 'thinking', text: 'Hm.' });
    else {
      await send(d, id, 'JOINS');
      d.says(id, { type: 'tool', id: 'step', name: 'Bash', input: {} });
      d.says(id, { type: 'toolResult', id: 'step', ok: true, declined: false, text: '', parts: [] });
      await settled();
      d.says(id, { type: 'injected', tag: queued(d, id)[0]?.id ?? '' });
      assert.equal(d.s.conversations.get(id)?.messages.at(-2)?.text, 'JOINS');
    }
    await d.call('interrupt', { id });
    d.done(id, false);
    assert.equal(d.lastOf(id).status, 'stopped');
    await send(d, id, 'and now?');
    assert.ok(!/reached|Do the work|JOINS/.test(given(d).at(-1) ?? ''), `${how}: ${given(d).at(-1)}`);
  }
});
