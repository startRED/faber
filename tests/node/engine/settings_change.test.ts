// How an agent changes the way it searches the web, from `engine/src/engine/settings_change.rs`. Left out: the four
// scenarios of `engine/tests/settings_change_retire.rs` on the shared process of Codex and on background commands (lanes
// turn and the drivers own what ends a process).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { decisionLog } from '../../../src/engine/approvals/decision_log.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { app } from '../../../src/engine/app.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { Conversation, Settings } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, settled, until } from './support/desk.ts';

const root = temporaryFolder('settings-change');
let desks = 0;
const CARD = 'faber.settings.web_search';
const desk = (settings: Settings = { permissions: 'ask' }) => openDesk({ folder: join(root, String((desks += 1))), settings });
type D = Awaited<ReturnType<typeof desk>>;
type Reply = [ok: boolean, text: string];
const calls = (d: D, id: string, call: string, input: unknown): Reply[] => {
  const replies: Reply[] = [];
  const turn = d.s.turns.current(id);
  assert.ok(turn);
  d.engine.tools['Settings']?.(turn, { type: 'toolboxCall', id: call, tool: 'Settings', input }, (ok, text) => void replies.push([ok, text]));
  return replies;
};
const working = (d: D, more: Partial<Conversation> = {}) => d.working('project', more);
const answer = (d: D, id: string, requestId: string, allow: boolean, always = false) => keyOf(d.call('answer', { id, turnId: d.lastOf(id).id, requestId, allow, always }));
const web = (d: D) => d.s.store.settings.now().webSearch;
const record = (d: D): unknown[] => {
  const file = join(d.dataDir, 'self-changes.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => { const { from, to, how, result } = JSON.parse(line) as Record<string, string>; return [from, to, how, result]; }) : [];
};

test('the person allows one change: written down, saved, told to the agent and shown on the reply', async () => {
  const d = await desk({ permissions: 'ask', webSearch: 'cached' });
  const { id } = await working(d);
  const replies = calls(d, id, 'web', { web_search: 'live' });
  assert.deepEqual(d.card(id, 'web')?.input, { from: 'cached', to: 'live' });
  assert.equal(d.card(id, 'web')?.tool, CARD);
  assert.equal(replies.length, 0);
  assert.equal(await answer(d, id, 'web', true), 'ok');
  await until(() => replies.length === 1);
  assert.match(replies[0]?.[1] ?? '', /^Saved/);
  assert.equal(web(d), 'live');
  await until(() => record(d).length === 2);
  assert.deepEqual(record(d), [['cached', 'live', 'once', 'allowed'], ['cached', 'live', 'once', 'saved']]);
  assert.ok(d.lastOf(id).tools?.some((tool) => tool.id === 'web' && tool.ok === true));
  assert.equal(d.s.conversations.get(id)?.allowAlways, undefined);
  assert.ok(d.s.turns.current(id), 'a looser web stops nothing');
  assert.deepEqual(d.answers(), [], 'the CLI never asked for it');
  assert.ok(d.told.some((e) => e.type === 'settings' && e.settings.webSearch === 'live' && e.settings.notifications === true), 'as Settings shows them');
});

test('a stricter web is answered first and then ends the turn', async () => {
  const d = await desk({ permissions: 'ask', faberTrust: true });
  const { id, turn } = await working(d);
  const order: string[] = [];
  d.s.news.on('settings', () => void order.push('news'));
  d.engine.tools['Settings']?.(turn, { type: 'toolboxCall', id: 'web', tool: 'Settings', input: { web_search: 'off' } }, () => void order.push('answer'));
  await until(() => order.length === 2);
  assert.deepEqual(order, ['answer', 'news']);
  assert.equal(d.live.has(id), false);
  assert.equal(d.s.turns.current(id), undefined);
  assert.equal(d.lastOf(id).status, 'stopped');
  assert.ok(d.lastOf(id).tools?.some((tool) => tool.id === 'web' && tool.ok === true));
  assert.deepEqual(d.loose, ['off']);
});

test('a no is written down and changes nothing, and a second answer is stale', async () => {
  const d = await desk();
  const { id } = await working(d);
  const replies = calls(d, id, 'web', { web_search: 'off' });
  assert.equal(await answer(d, id, 'web', false, true), 'ok');
  assert.equal(await answer(d, id, 'web', true), 'error.permission.stale');
  await until(() => replies.length === 1);
  assert.equal(replies[0]?.[0], false);
  assert.equal(web(d), undefined);
  assert.deepEqual(record(d), [['live', 'off', 'once', 'declined']]);
});

test('an Always is kept for the next change, until it is taken back', async () => {
  const d = await desk();
  const { id } = await working(d);
  calls(d, id, 'a', { web_search: 'cached' });
  d.s.conversations.edit(id, 'approvals', () => {});
  await answer(d, id, 'a', true, true);
  await until(() => web(d) === 'cached');
  await until(() => d.approvals.granted(id, CARD));
  // A stricter web ended that turn.
  await d.s.turns.sendByItself(id, 'Go on.', { why: 'wake.asked' });
  const replies = calls(d, id, 'b', { web_search: 'live' });
  await until(() => replies.length === 1);
  assert.equal(web(d), 'live');
  await d.call('forget_grant', { id, tool: CARD });
  calls(d, id, 'c', { web_search: 'off' });
  assert.ok(d.card(id, 'c'));
});

test('only the one field with one of its values, in a project turn that is not Plan', async () => {
  const d = await desk();
  const { id } = await working(d);
  for (const input of [{}, null, { web_search: 'on' }, { web_search: 'off', permissions: 'dontAsk' }, { webSearch: 'off' }, ['off']]) assert.match(calls(d, id, 'x', input)[0]?.[1] ?? '', /^Use only web_search/);
  const chat = await d.working('chat');
  assert.match(calls(d, chat.id, 'x', { web_search: 'off' })[0]?.[1] ?? '', /cannot change/);
  const plan = await desk({ permissions: 'plan', faberTrust: true });
  const planning = await working(plan);
  assert.match(calls(plan, planning.id, 'x', { web_search: 'off' })[0]?.[1] ?? '', /cannot change/);
  assert.equal(web(plan), undefined);
});

test('one change at a time', async () => {
  const d = await desk();
  const { id } = await working(d);
  calls(d, id, 'a', { web_search: 'off' });
  assert.match(calls(d, id, 'b', { web_search: 'cached' })[0]?.[1] ?? '', /already waiting/);
  assert.deepEqual(d.waiting(id), ['a']);
});

test('settings that changed between the card and the answer refuse it, also when they came back', async () => {
  for (const moves of [[{ webSearch: 'cached' }], [{ webSearch: 'cached' }, { webSearch: 'live' }], [{ grantsEpoch: 'other' }], [{ permissionsRevision: 'other' }]] as Settings[][]) {
    const d = await desk({ permissions: 'ask', webSearch: 'live' });
    const { id } = await working(d);
    const replies = calls(d, id, 'web', { web_search: 'live' });
    for (const move of moves) {
      const before = d.s.store.settings.now();
      const after = await d.s.store.settings.change((now) => ({ ...now, ...move }));
      // The news of a stricter web would end the turn; here only the change itself is under test.
      if (move.webSearch === undefined) d.s.news.say('settings', { before, after });
      else d.s.news.say('settings', { before: { ...before, webSearch: 'off' }, after });
    }
    assert.equal(await answer(d, id, 'web', true), 'error.permission.stale', JSON.stringify(moves));
    assert.equal(replies[0]?.[0], false);
    assert.deepEqual(record(d), []);
  }
});

test('the same web search picked again makes a card that waits stale, and a save of something else does not', async () => {
  for (const [picked, said] of [[['webSearch'], 'error.permission.stale'], [undefined, 'error.permission.stale'], [['appearance'], 'ok']] as const) {
    const d = await desk({ permissions: 'ask', webSearch: 'cached' });
    const { id } = await working(d);
    calls(d, id, 'web', { web_search: 'live' });
    const now = d.s.store.settings.now();
    d.s.news.say('settings', { before: now, after: now, ...(picked && { picked }) } as EngineNews['settings']);
    assert.equal(await answer(d, id, 'web', true), said, String(picked));
  }
});

test('trust or a grant that is taken back while the decision is written down saves nothing', async () => {
  for (const trust of [true, false]) {
    const d = await desk({ permissions: 'ask', faberTrust: trust });
    const { id } = await working(d, trust ? {} : { allowAlways: [CARD] });
    const replies = calls(d, id, 'web', { web_search: 'off' });
    // One kind of permission never stands in for the other.
    await d.s.store.settings.change((now) => ({ ...now, faberTrust: !trust }));
    if (!trust) d.s.conversations.edit(id, 'approvals', (c) => delete c.allowAlways);
    await until(() => replies.length === 1);
    assert.deepEqual(replies, [[false, 'The turn or saved preference changed; nothing was changed.']]);
    assert.equal(web(d), undefined);
    assert.ok(d.live.has(id), 'a refusal does not end the turn');
    await until(() => record(d).length === 2);
    assert.deepEqual(record(d).at(-1), ['live', 'off', trust ? 'trust' : 'always', 'failed']);
  }
});

test('a decision that cannot be written down, or a save that fails, changes nothing', async () => {
  const d = await desk({ permissions: 'ask', faberTrust: true });
  const { id } = await working(d);
  mkdirSync(join(d.dataDir, 'self-changes.jsonl'));
  const first = calls(d, id, 'a', { web_search: 'off' });
  await until(() => first.length === 1);
  assert.match(first[0]?.[1] ?? '', /could not record/);
  rmSync(join(d.dataDir, 'self-changes.jsonl'), { recursive: true });
  d.failing.settings = true;
  const second = calls(d, id, 'b', { web_search: 'off' });
  await until(() => second.length === 1);
  assert.deepEqual(second, [[false, 'Could not save web search. Nothing was changed.']]);
  assert.equal(web(d), undefined);
  assert.ok(d.live.has(id));
});

test('nothing changes while an update holds new work, nor after the turn ended', async () => {
  const d = await desk({ permissions: 'ask', faberTrust: true });
  const { id } = await working(d);
  d.s.news.say('held', { on: true });
  assert.match(calls(d, id, 'a', { web_search: 'off' })[0]?.[1] ?? '', /restart for an update/);
  d.s.news.say('held', { on: false });
  const replies = calls(d, id, 'b', { web_search: 'off' });
  d.done(id);
  await until(() => replies.length === 1);
  assert.equal(replies[0]?.[0], false);
  assert.equal(web(d), undefined);
});

test('the record keeps its newest half at the cap, and a line cut short never swallows the next', async () => {
  const folder = join(root, 'log');
  mkdirSync(folder);
  const file = join(folder, 'self-changes.jsonl');
  const line = `${JSON.stringify({ old: 'x'.repeat(90) })}\n`;
  writeFileSync(file, line.repeat(Math.ceil(200_000 / line.length)) + '{"cut":');
  const log = decisionLog(folder);
  assert.deepEqual(await Promise.all([log({ n: 1 }), log({ n: 2 })]), [true, true]);
  assert.ok(statSync(file).size < 101_000);
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(lines[0], line.trim());
  assert.deepEqual(lines.slice(-3), ['{"cut":', '{"n":1}', '{"n":2}']);
  assert.ok(await log({ kind: 'tools.remove', at: 1, to: null, from: { b: 1, a: [2] } }));
  assert.ok(readFileSync(file, 'utf8').endsWith('\n{"at":1,"from":{"a":[2],"b":1},"kind":"tools.remove","to":null}\n'), 'the names by order, as in the lines already there');
  await settled();
});

test('a save on the screen says what the person picked, also when the value stays as it was', async () => {
  let now: Settings = { webSearch: 'live' };
  const picks: unknown[] = [];
  const news = eventBus<EngineNews>((_, e) => {
    throw e;
  });
  news.on('settings', ({ picked }) => void picks.push(picked));
  const { handlers } = app({
    dataDir: root,
    installedDataDir: null,
    clock: { now: () => 0 },
    news,
    log: () => {},
    tell: () => {},
    shell: async () => null,
    store: { settings: { now: () => now, change: async (make: (was: Settings) => Settings) => (now = make(now)) }, conversations: {} },
  } as unknown as Services);
  await handlers?.save_settings?.({ patch: { webSearch: 'live' } }, {} as never);
  assert.deepEqual(picks, [['webSearch']]);
});

test('an update that holds new work, another mode or a Stop while the decision is written down saves nothing', async () => {
  const cases: Record<string, (d: D, id: string) => void> = {
    update: (d) => d.s.news.say('held', { on: true }),
    mode: (d, id) => void d.live.set(id, { ...d.live.get(id)!, permissions: 'plan' }),
    stop: (d, id) => d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true)),
  };
  for (const [name, happens] of Object.entries(cases)) {
    const d = await desk({ permissions: 'ask', faberTrust: true });
    const { id } = await working(d);
    const replies = calls(d, id, 'web', { web_search: 'off' });
    happens(d, id);
    await until(() => replies.length === 1);
    assert.deepEqual([replies[0]?.[0], web(d)], [false, undefined], name);
  }
});
