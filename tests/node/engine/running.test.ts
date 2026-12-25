// The running list: what Faber says is running, in which order, and when it says it. Ported from `engine/tests/running.rs`.
// Left out: answers that are stale, late or undelivered, and equal request ids of two conversations (approvals.test.ts); the
// quota readings (quota_watch.test.ts); a route that never comes (routing.test.ts); a driver that breaks (sessions.test.ts); and
// what older versions left in a project (projects.test.ts).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { inOrder } from '../../../src/engine/turns/running.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { RunningItem, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('running');
let desks = 0;
const desk = (more: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`), settings: { permissions: 'ask' }, ...more });
type List = { readonly revision: number; readonly items: readonly RunningItem[] };
const lists = (d: Desk): List[] => d.told.flatMap((event) => (event.type === 'running' ? [event as unknown as List] : []));
const states = (d: Desk): (string | undefined)[] => lists(d).map(({ items }) => items[0]?.state);
const send = (d: Desk, vendor: Vendor | 'auto' = 'claude', more: object = {}): Promise<unknown> =>
  d.s.turns.send({ area: 'chat', text: 'Why is the sky blue?', images: [], files: [], choice: { vendor }, ...more } as never);
const only = (d: Desk): RunningItem => {
  const { items } = d.s.turns.running();
  assert.equal(items.length, 1);
  return items[0] as RunningItem;
};

test('a turn is listed as working, a request makes it need the person, and its end takes it off', async () => {
  const d = await desk();
  assert.deepEqual([d.s.turns.running().revision, d.s.turns.running().items], [0, []]);
  await send(d);
  await settled();
  const { conversationId: id, turnId } = only(d);
  for (const request of ['w1', 'w2']) {
    await d.asks(id, request, 'Write', { file_path: 'a.txt', content: 'one' });
    const row = only(d);
    assert.deepEqual([row.state, row.turnId, row.area, row.vendor, row.title], ['needsYou', turnId, 'chat', 'claude', 'Why is the sky blue?']);
    assert.deepEqual([row.permissions.map((p) => [p.requestId, p.tool]), row.since, 'projectId' in row], [[[request, 'Write']], d.lastOf(id).at, false]);
    await d.call('answer', { id, turnId, requestId: request, allow: true, always: false } as never);
    assert.equal(only(d).state, 'working');
  }
  d.done(id);
  await settled();
  const all = lists(d);
  assert.deepEqual(states(d), ['working', 'needsYou', 'working', 'needsYou', 'working', undefined]);
  assert.deepEqual(all.map(({ revision }) => revision), all.map((_, n) => n + 1), 'each list is the one before plus one');
  assert.deepEqual([d.s.turns.running().revision, d.s.turns.running().items], [all.length, []], 'the snapshot is the latest list');
});

test('a list is told only when it differs from the one before, however long the reply', async () => {
  const d = await desk();
  const others = [await d.working('project'), await d.working()];
  const { id } = await d.working();
  const before = lists(d).length;
  let order = 0;
  const { projects } = d.s.store;
  const now = projects.now.bind(projects);
  Object.assign(projects, { now: () => ((order += 1), now()) });
  for (let n = 0; n < 1500; n += 1) {
    d.says(id, { type: 'tool', id: `t${n}`, name: 'Read', input: { file_path: `f${n}.txt` } } as never);
    d.says(id, { type: 'toolResult', id: `t${n}`, ok: true, declined: false, text: `line ${n}`, parts: [] } as never);
  }
  d.says(id, { type: 'text', text: 'Read them all.' });
  d.done(id);
  await settled();
  assert.equal(d.lastOf(id).tools?.length, 1500, 'every step reached the reply');
  const since = lists(d).slice(before);
  assert.ok(since.length <= 5, `${since.length} lists`);
  for (const [n, { items }] of lists(d).entries()) if (n > 0) assert.notDeepEqual(items, lists(d)[n - 1]?.items, 'two equal lists in a row');
  assert.deepEqual(d.s.turns.running().items.map((i) => i.conversationId), others.map((o) => o.id));
  assert.ok(order < 1500, `the projects were read ${order} times`);
});

test('a reply reads as finished when the agent stops writing, not when the CLI closes its turn', async () => {
  const d = await desk();
  const { id } = await d.working();
  d.says(id, { type: 'text', text: 'It scatters.' });
  d.clock.tick(1000);
  d.says(id, { type: 'settled' });
  const reply = d.lastOf(id);
  assert.deepEqual([reply.status, reply.finishedAt, only(d).settled], ['streaming', d.clock.now(), true]);
  d.clock.tick(1500);
  d.done(id);
  await settled();
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).finishedAt], ['done', reply.finishedAt]);
});

test('blocks where somebody asks come first, then the order of the projects with the Chat last, and who asks leads its block', () => {
  const row = (conversationId: string, projectId: string | undefined, state: RunningItem['state'], since: number) =>
    ({ conversationId, area: projectId === undefined ? 'chat' : 'project', ...(projectId === undefined ? {} : { projectId }), state, since }) as RunningItem;
  const rows = [row('alpha', 'one', 'working', 1), row('bravo', 'two', 'working', 2), row('charlie', 'two', 'needsYou', 3), row('delta', undefined, 'needsYou', 4)];
  const order = (items: readonly RunningItem[]): string[] => inOrder(items, ['one', 'two']).map((i) => i.conversationId);
  assert.deepEqual(order(rows), ['charlie', 'bravo', 'delta', 'alpha']);
  assert.deepEqual(order([...rows].reverse()), ['charlie', 'bravo', 'delta', 'alpha']);
  assert.deepEqual(order(rows.map((r) => ({ ...r, state: 'working' as const }))), ['alpha', 'bravo', 'charlie', 'delta']);
});

test('a running conversation that is renamed is listed again, with nothing else changed', async () => {
  const d = await desk();
  const { id } = await d.working();
  await d.asks(id, 'w', 'Write', { file_path: 'a.txt', content: '' });
  const [before, { revision }] = [only(d), d.s.turns.running()];
  await d.call('rename', { id, title: 'Quarterly report' });
  assert.deepEqual([d.s.turns.running().revision, only(d)], [revision + 1, { ...before, title: 'Quarterly report' }]);
});

test('a reply in Auto is listed at once without an AI, and the same row gets one when the choice is made', async () => {
  const d = await desk();
  const chosen = Promise.withResolvers<null>();
  Object.assign(d.s.routing, { route: () => chosen.promise });
  await send(d, 'auto');
  const waiting = only(d);
  assert.deepEqual([waiting.vendor, waiting.model, waiting.state], [undefined, undefined, 'working']);
  chosen.resolve(null);
  await settled();
  assert.deepEqual([only(d).vendor, only(d).turnId], ['claude', waiting.turnId]);
});

test('stopping while Auto still chooses takes the row off, and nothing starts later', async () => {
  const d = await desk();
  const chosen = Promise.withResolvers<null>();
  Object.assign(d.s.routing, { route: () => chosen.promise });
  await send(d, 'auto');
  const { conversationId: id } = only(d);
  await d.call('interrupt', { id });
  assert.deepEqual([d.s.turns.running().items, d.lastOf(id).status], [[], 'stopped']);
  await settled();
  assert.deepEqual(states(d), ['working', undefined]);
  chosen.resolve(null);
  await settled();
  assert.deepEqual([d.commands.length, d.s.turns.running().items], [0, []]);
});

test('a start that fails after the choice ends the reply with why, and takes the row off', async () => {
  const d = await desk();
  const chosen = Promise.withResolvers<null>();
  Object.assign(d.s.routing, { route: () => chosen.promise });
  await send(d, 'auto', { area: 'project', projectId: 'p' });
  const { conversationId: id } = only(d);
  Object.assign(d.s.sessions, { start: async () => Promise.reject(new Fail('error.projectGone')) });
  chosen.resolve(null);
  await settled();
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).error, d.s.turns.running().items], ['error', 'error.projectGone', []]);
});

test('a message that is refused lists nothing and makes no conversation', async () => {
  const d = await desk();
  Object.assign(d.s.projects, { folder: async () => Promise.reject(new Fail('error.projectGone')) });
  assert.equal(await keyOf(send(d, 'claude', { area: 'project', projectId: 'no-such-project' })), 'error.projectGone');
  assert.deepEqual([d.s.turns.running().items, [...d.s.conversations.loaded()].length, d.disk.size], [[], 0, 0]);
});

test('a run that ends is marked until the person sees it, and one they stopped is not', async () => {
  const d = await desk();
  const [ended, stopped] = [await d.working(), await d.working()];
  d.says(ended.id, { type: 'text', text: 'It scatters. More on that.' });
  d.done(ended.id);
  await d.call('interrupt', { id: stopped.id });
  d.done(stopped.id, false);
  await settled();
  assert.deepEqual([d.lastOf(stopped.id).status, d.s.turns.running().items], ['stopped', []]);
  const mark = (id: string) => d.s.conversations.get(id)?.ended;
  assert.deepEqual([mark(ended.id)?.kind, typeof mark(ended.id)?.line, mark(stopped.id)], ['done', 'string', undefined]);
  await d.call('seen', { id: ended.id });
  assert.equal(mark(ended.id), undefined);
});

test('a running conversation that is deleted leaves the list', async () => {
  const d = await desk();
  const [gone, stays] = [await d.working(), await d.working()];
  await d.asks(gone.id, 'w', 'Write', { file_path: 'a.txt', content: '' });
  await d.call('remove', { id: gone.id });
  await settled();
  assert.deepEqual(d.s.turns.running().items.map((i) => i.conversationId), [stays.id]);
});

test('a name never keeps control or invisible characters, and keeps the joiners that spell', async () => {
  const d = await desk();
  const { id } = await d.working();
  const named = async (title: string): Promise<string | undefined> => {
    await d.call('rename', { id, title });
    return d.s.conversations.get(id)?.title;
  };
  assert.equal(await named('  A\u0007B\u202eC\u200bD\u2028E\n '), 'ABCDE');
  assert.equal(await named('\u0007\u200b \u202e'), 'ABCDE', 'nothing visible changes nothing');
  for (const word of ['\u0646\u0627\u0645\u0647\u200c\u0627\u06cc', '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}']) assert.equal(await named(word), word);
});
