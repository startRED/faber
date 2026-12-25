// A saved wait returns once, and is never paid for twice. Ported from the tests of `engine/src/engine/wait.rs` and the part
// of `engine/tests/resume_cut.rs` on a return already in the queue.
//
// Left out: `saved_wait_reads_keep_checks_working…` (the state of a conversation, core's own test) and the plan approval that
// goes ahead of the queue inside `local_wake_respects…` (lane turn).
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { snap } from '../../../src/core/budget.ts';
import { LOOK_AGAIN } from '../../../src/engine/wait.ts';
import type { WaitCheck } from '../../../src/shared/engine.ts';
import type { Conversation, Message, QueuedTurn, WaitingOn } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('wait');
let desks = 0;
const desk = (more: Partial<DeskOptions> = {}): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`), ...more });

const waitOf = (d: Desk, id: string): WaitingOn | undefined => d.s.conversations.get(id)?.waitingOn;
const onDisk = (d: Desk, id: string): WaitingOn | undefined => d.disk.get(id)?.waitingOn;
const returns = (d: Desk, id: string): number => {
  const c = d.s.conversations.get(id);
  return [...(c?.messages ?? []), ...(c?.queued ?? [])].filter((m) => m.wake?.why === 'wake.wait').length;
};
const passes = async (d: Desk, ms: number): Promise<void> => {
  d.clock.tick(ms);
  await settled();
};
/** A project conversation at rest that waits for something, in five minutes. */
const waiting = async (d: Desk, on: { conversations?: string[]; until?: number } = {}): Promise<string> => {
  const { id } = await d.working('project');
  await d.waits.wait(id, on, 'the render');
  d.done(id);
  await settled();
  return id;
};
const check = (d: Desk, id: string, since: number | undefined, until: number | undefined): Promise<WaitCheck> => d.call('wake_wait', { id, since: since ?? 0, until: until ?? 0 }) as Promise<WaitCheck>;
const out = () => snap({ billing: 'unknown' });

test('its time comes and the agent goes back once, with its own note and one receipt', async () => {
  const d = await desk();
  const id = await waiting(d);
  const { since, until } = waitOf(d, id) as WaitingOn;
  assert.deepEqual([until, onDisk(d, id)?.note], [(since as number) + LOOK_AGAIN, 'the render']);
  await passes(d, LOOK_AGAIN - 1);
  assert.equal(returns(d, id), 0);
  await passes(d, 1);
  assert.equal(returns(d, id), 1);
  assert.equal(waitOf(d, id), undefined);
  const sent = d.s.conversations.get(id)?.messages.at(-2);
  assert.equal(sent?.id, `wait-${since}-${until}`);
  assert.ok(sent?.text.includes('Your saved wait: the render'));
  await d.waits.goBack(id, 'late event');
  await passes(d, LOOK_AGAIN * 3);
  assert.equal(returns(d, id), 1);
});

test('a wait keeps what was read of the pull request so far, and the one who follows it hears of the wait', async () => {
  const d = await desk();
  d.around.pr = { number: 93, state: 'passing', head: 'abc' };
  const id = await waiting(d);
  assert.deepEqual([onDisk(d, id)?.pr, d.around.prWaits], [d.around.pr, [`started ${id}`]], 'an old green is no news to this wait');
});

test('behind a running turn it waits in the queue, once', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  await d.waits.wait(id, {}, 'the result');
  await Promise.all([d.waits.goBack(id, 'deadline'), d.waits.goBack(id, 'duplicate')]);
  assert.equal(d.s.conversations.get(id)?.queued?.length, 1);
  assert.equal(waitOf(d, id), undefined);
});

test('a conversation it waits for that still works is not asked about, and one that ended is', async () => {
  const d = await desk();
  const child = await d.working('project');
  const lead = await waiting(d, { conversations: [child.id] });
  const before = waitOf(d, lead)?.until as number;
  await passes(d, LOOK_AGAIN);
  assert.ok((waitOf(d, lead)?.until as number) > before);
  assert.equal(returns(d, lead), 0);
  d.done(child.id);
  await settled();
  await passes(d, LOOK_AGAIN);
  assert.equal(returns(d, lead), 1);
});

test('one that waits for its own command still works', async () => {
  for (const keep of [false, true]) {
    const d = await desk();
    const child = await d.working('project');
    if (keep) await d.call('keep_going', { id: child.id, on: true });
    d.around.work.set(child.id, { commands: 1, agents: 0, label: 'cargo test', since: 0, running: [{ command: 'cargo test', started: d.clock.now() }] });
    d.says(child.id, { type: 'text', text: 'Testing.' });
    d.done(child.id);
    await settled();
    const lead = await waiting(d, { conversations: [child.id] });
    await passes(d, LOOK_AGAIN);
    assert.equal(returns(d, lead), 0, `keep going: ${keep}`);
    assert.equal(waitOf(d, lead)?.problem, undefined);
  }
});

test('a decision still open on its reply holds the return', async () => {
  const d = await desk({ settings: { permissions: 'ask' } });
  const { id } = await d.working('project');
  await d.waits.wait(id, {}, 'check');
  await d.asks(id, 'w', 'Write', { file_path: 'a.txt', content: '' });
  const until = waitOf(d, id)?.until as number;
  await passes(d, LOOK_AGAIN);
  assert.ok((waitOf(d, id)?.until as number) > until);
  assert.equal(returns(d, id), 0);
  assert.deepEqual(d.waiting(id), ['w']);
});

test('Stop saves why at once, and its time sends nothing', async () => {
  const d = await desk();
  const id = await waiting(d);
  await d.call('interrupt', { id });
  await d.s.conversations.saved(id);
  assert.equal(onDisk(d, id)?.problem, 'reason.wait.stopped');
  assert.equal(d.s.turns.running().items.length, 0);
  await d.waits.goBack(id, 'event');
  await passes(d, LOOK_AGAIN * 2);
  assert.equal(returns(d, id), 0);
});

test('an archived one, a paused project and a closing Faber send nothing', async () => {
  const d = await desk();
  const [archived, paused] = [await waiting(d), await waiting(d)];
  d.s.conversations.edit(archived, 'conversations', (c) => void (c.archivedAt = 1));
  await d.waits.goBack(archived, 'event');
  assert.equal(waitOf(d, archived)?.problem, 'reason.wait.archived');
  await d.s.store.projects.change((all) => all.map((p) => ({ ...p, paused: true })));
  await d.waits.goBack(paused, 'event');
  assert.equal(waitOf(d, paused)?.problem, 'reason.project.paused');
  await d.engine.stop();
  assert.deepEqual(await check(d, archived, 10, 20), { state: 'closing' });
  await passes(d, LOOK_AGAIN * 2);
  assert.equal(returns(d, archived) + returns(d, paused), 0);
});

test('an account with no room leaves the reason, and only new evidence about it opens the return, once', async () => {
  const d = await desk();
  const id = await waiting(d);
  d.around.snaps.claude = out();
  await passes(d, LOOK_AGAIN);
  assert.equal(waitOf(d, id)?.problem, 'error.noSubscription');
  assert.equal(onDisk(d, id)?.problem, 'error.noSubscription');
  await passes(d, LOOK_AGAIN * 3);
  assert.equal(returns(d, id), 0, 'time alone opens nothing');
  d.around.snaps.claude = snap({ billing: 'subscription', windows: [['five_hour', { used: 0.95, resetsAt: d.clock.now() / 1000 + 3600, readAt: d.clock.now() / 1000, length: 18_000 }]] });
  d.s.news.say('quota', { vendor: 'claude' });
  await settled();
  assert.equal(waitOf(d, id)?.problem, 'reason.budget.other');
  d.around.snaps = {};
  d.s.news.say('quota', { vendor: 'claude' });
  d.s.news.say('clis', undefined as never);
  await settled();
  assert.equal(returns(d, id), 1);
});

test('an AI that the project’s publishing rule leaves out is no room for the return', async () => {
  const d = await desk();
  const id = await waiting(d);
  await d.s.projects.edit('p', (p) => ({ ...p, limits: { requirePublishApproval: true } }));
  d.around.vendors = ['gemini'];
  d.s.conversations.edit(id, 'turns', (c) => void (c.choice = { vendor: 'auto' }));
  await passes(d, LOOK_AGAIN);
  assert.equal(waitOf(d, id)?.problem, 'error.noSubscription');
  assert.equal(returns(d, id), 0);
});

test('one whose delivery is not known never goes again, whatever is heard', async () => {
  const d = await desk();
  const id = await waiting(d);
  d.s.conversations.edit(id, 'waits', (c) => void (c.waitingOn = { ...(c.waitingOn as WaitingOn), problem: 'reason.wait.delivery' }));
  d.s.news.say('quota', { vendor: 'claude' });
  await d.waits.goBack(id, 'late event');
  await passes(d, LOOK_AGAIN * 3);
  assert.equal(returns(d, id), 0);
});

test('the return is on the disk before it goes: a full disk sends nothing, tries once more, then says so', async () => {
  const d = await desk();
  const id = await waiting(d);
  d.failing.saves = true;
  await passes(d, LOOK_AGAIN);
  assert.equal(returns(d, id), 0);
  assert.equal(waitOf(d, id)?.problem, undefined, 'one more try comes');
  await passes(d, 15_000);
  assert.deepEqual([waitOf(d, id)?.problem, waitOf(d, id)?.storageBlocked], ['error.chat.saveFailed', true]);
  assert.equal(returns(d, id), 0);
  d.failing.saves = false;
  await passes(d, LOOK_AGAIN);
  await passes(d, 1);
  assert.equal(returns(d, id), 1, 'nothing was sent before, so a disk that works again opens it');
});

test('Stop, an archive or another wait between the two tries is respected', async () => {
  for (const between of ['stop', 'archive', 'replace']) {
    const d = await desk();
    const id = await waiting(d);
    d.failing.saves = true;
    await passes(d, LOOK_AGAIN);
    d.failing.saves = false;
    if (between === 'stop') await d.call('interrupt', { id });
    if (between === 'archive') d.s.conversations.edit(id, 'conversations', (c) => void (c.archivedAt = 1));
    if (between === 'replace') await d.waits.wait(id, {}, 'another');
    await passes(d, 15_000);
    assert.equal(returns(d, id), 0, between);
    if (between === 'replace') assert.deepEqual([waitOf(d, id)?.note, waitOf(d, id)?.problem], ['another', undefined]);
  }
});

test('a wait that cannot be saved is not there, and the agent hears why', async () => {
  const d = await desk();
  const id = await waiting(d);
  const before = waitOf(d, id);
  d.failing.saves = true;
  assert.equal(await keyOf(d.waits.wait(id, {}, 'new')), 'error.chat.saveFailed');
  assert.deepEqual(waitOf(d, id), before);
});

test('after a restart its time stands, a receipt already there ends it, and an uncertain one stays', async () => {
  const d = await desk();
  const [plain, received, unsure] = [await waiting(d), await waiting(d), await waiting(d)];
  const w = waitOf(d, received) as WaitingOn;
  d.s.conversations.edit(received, 'turns', (c) => void (c.queued = [{ id: `wait-${w.since}-${w.until}`, text: 'x', choice: { vendor: 'auto' }, at: 1, held: true, wake: { why: 'wake.wait' } } as QueuedTurn]));
  d.s.conversations.edit(unsure, 'waits', (c) => void (c.waitingOn = { ...(c.waitingOn as WaitingOn), problem: 'reason.wait.delivery', storageBlocked: true }));
  await Promise.all([plain, received, unsure].map((id) => d.s.conversations.saved(id)));
  await d.engine.stop();

  const next = await desk({ disk: d.disk, start: d.clock.now() + 60_000 });
  assert.equal(waitOf(next, plain)?.until, w.until);
  await passes(next, LOOK_AGAIN - 60_000);
  assert.deepEqual([plain, received, unsure].map((id) => returns(next, id)), [1, 1, 0]);
  assert.equal(waitOf(next, received), undefined);
  assert.equal(waitOf(next, unsure)?.problem, 'reason.wait.delivery');
});

test('a wait blocked by the disk goes on after a restart', async () => {
  const d = await desk();
  const id = await waiting(d);
  d.s.conversations.edit(id, 'waits', (c) => void (c.waitingOn = { ...(c.waitingOn as WaitingOn), problem: 'error.chat.saveFailed', storageBlocked: true }));
  await d.s.conversations.saved(id);
  const next = await desk({ disk: d.disk, start: d.clock.now() });
  assert.deepEqual([waitOf(next, id)?.problem, waitOf(next, id)?.storageBlocked, onDisk(next, id)?.problem], [undefined, undefined, undefined]);
  await passes(next, LOOK_AGAIN);
  assert.equal(returns(next, id), 1);
});

test('a local check names the exact wait, and says what it found without words of its own', async () => {
  const d = await desk({ settings: { permissions: 'ask' } });
  const child = await d.working('project');
  const id = await waiting(d, { conversations: [child.id] });
  const w = waitOf(d, id) as WaitingOn;
  assert.deepEqual(await check(d, id, w.since, w.until), { state: 'tooSoon', until: w.until });
  assert.deepEqual(await check(d, id, w.since, (w.until as number) + 1), { state: 'obsolete' });
  assert.deepEqual(await check(d, 'nobody', w.since, w.until), { state: 'obsolete' });
  // The timer has not run yet: the clock moves without it.
  const at = d.clock.now;
  const later = (ms: number): void => void Object.assign(d.clock, { now: () => at.call(d.clock) + ms });
  later(LOOK_AGAIN + 1);
  const deferred = await check(d, id, w.since, w.until);
  assert.equal(deferred.state, 'deferred');
  assert.deepEqual(await check(d, id, w.since, w.until), { state: 'obsolete' }, 'it moved');
  d.done(child.id);
  await settled();
  later(LOOK_AGAIN * 3);
  const { until } = waitOf(d, id) as WaitingOn;
  assert.deepEqual(await check(d, id, w.since, until), { state: 'admitted' });
  assert.deepEqual(await check(d, id, w.since, until), { state: 'alreadyHandled' });
  assert.equal(returns(d, id), 1);
});

test('waiting for the reset is refused as out of date for a conversation at rest or gone', async () => {
  const d = await desk();
  const { id } = await d.working('project');
  d.done(id);
  await settled();
  const last = d.s.conversations.get(id)?.messages.at(-1)?.id;
  assert.equal(await keyOf(d.call('wait_turn', { id, turnId: last ?? '' })), 'error.permission.stale');
  assert.equal(await keyOf(d.call('wait_turn', { id: 'gone', turnId: 'gone' })), 'error.permission.stale');
});

test('a local check never goes past a problem, and a conversation outside a project has none', async () => {
  const d = await desk();
  const id = await waiting(d);
  const w = waitOf(d, id) as WaitingOn;
  d.s.conversations.edit(id, 'waits', (c) => void (c.waitingOn = { ...w, problem: 'reason.wait.delivery' }));
  assert.deepEqual(await check(d, id, w.since, w.until), { state: 'blocked', reason: 'reason.wait.delivery' });
  const chat = await d.working('chat');
  await d.waits.wait(chat.id, {}, '');
  const c = waitOf(d, chat.id) as WaitingOn;
  assert.deepEqual(await check(d, chat.id, c.since, c.until), { state: 'obsolete' });
});

test('a message of the person ends the wait and its timer', async () => {
  const d = await desk();
  const id = await waiting(d);
  await d.s.turns.sendByItself(id, 'Something else.', { why: 'wake.asked' });
  d.done(id);
  await settled();
  assert.equal(waitOf(d, id), undefined);
  await passes(d, LOOK_AGAIN * 2);
  assert.equal(returns(d, id), 0);
});

// ---- A return that waited in the queue when Faber closed ----

const cutWith = async (queued: Partial<QueuedTurn>, last: Partial<Message> = {}): Promise<{ d: Desk; id: string }> => {
  const d = await desk();
  const { id } = await d.working('project');
  d.done(id);
  await settled();
  d.s.conversations.message(id, d.lastOf(id).id, (m) => Object.assign(m, { status: 'stopped', closed: true, ...last }));
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'wait-1-2', text: 'Look.', choice: { vendor: 'auto' }, at: 1, wake: { why: 'wake.wait' }, ...queued } as QueuedTurn]));
  return { d, id };
};
test('a return already in the queue is the one that picks up, and there is no second', async () => {
  const { d, id } = await cutWith({});
  assert.equal(await d.waits.resumeQueued(id), true);
  await settled();
  const c = d.s.conversations.get(id) as Conversation;
  assert.deepEqual([c.queued?.length ?? 0, c.messages.at(-2)?.id, c.messages.at(-2)?.wake?.waitRestart], [0, 'wait-1-2', 'resumed']);
});

test('it stays where it is with no room, after Stop, or when the last delivery is not known', async () => {
  const cases: [string, (d: Desk, id: string) => void][] = [
    ['room', (d) => void (d.around.snaps.claude = out())],
    ['stop', (d, id) => void d.s.conversations.edit(id, 'turns', (c) => void (c.stopped = true))],
    ['unknown', (d, id) => void d.s.conversations.message(id, d.lastOf(id).id, (m) => Object.assign(m, { status: 'error', error: 'reason.sharedServiceDeliveryUnknown' }))],
  ];
  for (const [name, make] of cases) {
    const { d, id } = await cutWith({});
    make(d, id);
    assert.equal(await d.waits.resumeQueued(id), false, name);
    assert.equal(d.s.conversations.get(id)?.queued?.length, 1, name);
  }
  const { d, id } = await cutWith({ wake: { why: 'wake.other' } });
  assert.equal(await d.waits.resumeQueued(id), null, 'another message is no return');
});
