// More of Keep going: pacing, rests in the running list, what it may not spend on, a command lost with its process and the
// questions it never goes past. Ported from `engine/tests/keep_going.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { snap } from '../../../src/core/budget.ts';
import { sessionFrom } from '../../../src/contract/driver.ts';
import type { Conversation, KeepGoing, Message, WrapUp } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('keep-going-more');
let count = 0;
const desk = (more: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(count += 1)}`), ...more });
const messages = (d: Desk, id: string): readonly Readonly<Message>[] => (d.s.conversations.get(id) ?? d.disk.get(id))?.messages ?? [];
const keep = (d: Desk, id: string): KeepGoing | undefined => d.s.conversations.get(id)?.keepGoing;
const halts = (d: Desk): readonly string[] => d.told.flatMap((e) => (e.type === 'halted' ? [e.why] : []));
const row = (d: Desk, id: string) => d.s.turns.running().items.find((item) => item.conversationId === id);
const started = async (d: Desk, more: Partial<Conversation> = {}): Promise<string> => {
  const { id } = await d.working('project', more);
  await d.call('keep_going', { id, on: true });
  return id;
};
const answers = async (d: Desk, id: string, text: string, { ok = true, secs = 90 } = {}): Promise<void> => {
  d.clock.tick(secs * 1000);
  if (text !== '') d.says(id, { type: 'text', text });
  d.done(id, ok);
  await settled();
};
const passes = async (d: Desk, secs: number): Promise<void> => {
  d.clock.tick(secs * 1000);
  await settled();
};
const week = (d: Desk, resetsIn: number, used: number) => snap({ billing: 'subscription', windows: [['seven_day', { used, resetsAt: d.clock.now() / 1000 + resetsIn, readAt: d.clock.now() / 1000, length: 604_800 }]] });
/** A reply that ended and a conversation at rest, with Keep going still off. */
const rested = async (d: Desk): Promise<string> => {
  const { id } = await d.working('project');
  await answers(d, id, 'One done.');
  return id;
};

test('a week that is being spent fast never holds Keep going back', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.snaps.claude = week(d, 6 * 86_400, 0.8);
  await answers(d, id, 'One done.');
  assert.equal(messages(d, id).length, 4);
  assert.deepEqual([keep(d, id)?.waiting, keep(d, id)?.waitUntil, halts(d)], [undefined, undefined, []]);
});

test('an account still unread rests again each time, counted, and goes on once it is read', async () => {
  const d = await desk();
  const id = await rested(d);
  d.around.snaps.claude = snap({ billing: 'unknown' });
  await d.call('keep_going', { id, on: true });
  await settled();
  assert.equal(keep(d, id)?.failed, 1);
  await passes(d, 60);
  assert.deepEqual([keep(d, id)?.failed, keep(d, id)?.waiting?.why, messages(d, id).length], [2, 'retry', 2]);
  d.around.snaps = {};
  await passes(d, 300);
  assert.equal(messages(d, id).length, 4);
  assert.deepEqual(halts(d), []);
});

test('with no reset known it waits ten minutes on screen and does not stop', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.snaps.claude = snap({ billing: 'subscription', reach: { out: null } });
  await answers(d, id, 'One done.');
  assert.equal(keep(d, id)?.waitUntil, d.clock.now() / 1000 + 600);
  assert.deepEqual([halts(d), messages(d, id).at(-1)?.halt], [[], undefined]);
});

test('a retry rest keeps its row in the running list with its progress, and the row goes when Keep going is off', async () => {
  const d = await desk();
  const id = await started(d);
  await answers(d, id, '', { ok: false });
  const resting = row(d, id);
  assert.deepEqual([resting?.keepGoing, resting?.keepWait?.why], [true, 'retry']);
  assert.equal(resting?.keepProgress?.turns, 0);
  assert.ok((resting?.keepProgress?.since ?? 0) > 0);
  await d.call('keep_going', { id, on: false });
  await settled();
  assert.equal(row(d, id), undefined);
});

test('the stop line leaves a reply also when Keep going is off', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  await answers(d, id, 'Checked it.\n**[keep going: stop]**\nThe hook said ok.');
  assert.equal(messages(d, id).at(-1)?.text, 'Checked it.\nThe hook said ok.');
  assert.deepEqual(halts(d), []);
});

test('unattended work never moves to an AI billed per use: it waits for the one that is out', async () => {
  const d = await desk();
  const id = await started(d);
  d.around.vendors = ['claude', 'codex'];
  d.around.snaps.codex = snap({ billing: 'usageBilled' });
  d.around.snaps.claude = week(d, 3600, 0.995);
  await answers(d, id, 'One done.');
  assert.notEqual(keep(d, id)?.waitUntil, undefined);
  assert.equal(messages(d, id).length, 2);
  assert.deepEqual(halts(d), []);
});

test('a turn held by an install rests as busy, is no failure and goes soon after', async () => {
  const d = await desk();
  const id = await rested(d);
  d.s.news.say('held', { on: true });
  await d.call('keep_going', { id, on: true });
  await settled();
  assert.deepEqual([keep(d, id)?.waiting?.why, keep(d, id)?.failed], ['busy', 0]);
  d.s.news.say('held', { on: false });
  await passes(d, 30);
  assert.equal(messages(d, id).filter((m) => m.wake?.why === 'wake.keepGoing').length, 1);
  assert.deepEqual(halts(d), []);
});

test('a command lost with its process wakes Keep going on exactly one new turn', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const d = await desk({ vendor });
    const id = await started(d);
    const { sid } = d.live.get(id) as { sid: number };
    d.background.heard(id, sid, vendor, sessionFrom(() => {}), { kind: 'start', id: 'render', command: 'cargo build', stoppable: true, turnEnded: false });
    await answers(d, id, 'It builds.', { secs: 1 });
    assert.equal(keep(d, id)?.waiting?.why, 'command', vendor);
    d.live.delete(id);
    d.background.exited(id, sid);
    d.background.exited(id, sid);
    await settled();
    const woken = () => messages(d, id).filter((m) => m.role === 'user' && m.wake && m.wake.why !== 'wake.asked').length;
    // Long before the wait for the command would have ended by itself.
    await passes(d, 10);
    assert.equal(woken(), 1, vendor);
    await passes(d, 1800);
    assert.equal(woken(), 1, vendor);
    assert.equal(d.background.results(id, null, 1)[0]?.state, null);
  }
});

test('a question the person already answered does not stop Keep going', async () => {
  const d = await desk();
  const id = await started(d);
  d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.tools = [{ id: 'q', name: 'AskUserQuestion', ok: true } as never]));
  await answers(d, id, 'I used Rust.');
  assert.deepEqual(halts(d), []);
  assert.equal(messages(d, id).length, 4);
});

test('a question card already open stays for the person when Keep going is turned on, and the row says so', async () => {
  for (const bigger of [false, true]) {
    const d = await desk();
    const { id } = await d.working('project');
    await d.asks(id, 'q', 'AskUserQuestion', { questions: [{ question: 'Which stack?', header: 'Stack', multiSelect: false, options: [{ label: 'Rust' }, { label: 'Go' }] }], ...(bigger ? { bigger: true } : {}) });
    await d.call('keep_going', { id, on: true });
    await passes(d, 3600);
    assert.deepEqual([d.waiting(id), d.answers(), halts(d)], [['q'], [], []], `bigger ${bigger}`);
    assert.equal(row(d, id)?.state, 'needsYou');
  }
});

const box = (outcome: 'done' | 'needsYou'): WrapUp => ({ recap: 'So far.', outcome, done: outcome === 'done', ...(outcome === 'needsYou' ? { ask: 'Write the docs now?', actions: ['Write them', 'Not now'] } : {}), summary: { did: 'd', result: 'r', notDone: '', verified: 'v' } }) as WrapUp;
const ends = async (d: Desk, id: string, wrapUp: WrapUp): Promise<void> => {
  d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.wrapUp = wrapUp));
  await answers(d, id, 'Login fixed.');
};

test('a closing box that says the request is done ends Keep going on the first time', async () => {
  const d = await desk();
  const id = await started(d);
  await ends(d, id, box('done'));
  await passes(d, 3600);
  assert.deepEqual([keep(d, id), messages(d, id).length, halts(d)], [undefined, 2, ['reason.keepGoing.done']]);
});

test('a closing box that asks stops Keep going and stays unanswered, turned on before it or after', async () => {
  for (const when of ['before', 'after']) {
    const d = await desk();
    const { id } = await d.working('project');
    if (when === 'before') await d.call('keep_going', { id, on: true });
    await ends(d, id, box('needsYou'));
    if (when === 'after') await d.call('keep_going', { id, on: true });
    await passes(d, 3600);
    assert.deepEqual([keep(d, id), messages(d, id).length, halts(d)], [undefined, 2, ['reason.keepGoing.asked']], when);
    assert.equal(d.s.conversations.get(id)?.messages.at(-1)?.wrapUp?.answered, undefined);
  }
});
