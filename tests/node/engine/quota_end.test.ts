// A turn whose AI says in its last words that the plan is used up, and one that moved to another AI and ends badly there. The
// real routing and turns, with sessions that only listen.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, settled } from './support/desk.ts';
import { quotaDesk, type QuotaDesk } from './support/quota_desk.ts';
import { NOW } from './support/routing_desk.ts';

const HOUR = 3600;
const LIMIT = "You've hit your usage limit. Try again later.";
const dies = async (d: QuotaDesk, id: string, message: string): Promise<void> => {
  const from = d.live.get(id)?.sid ?? 0;
  // As the real sessions do: the process is let go before the turn hears why.
  d.s.sessions.retire(id, true);
  d.says(id, { type: 'error', message, fatal: true }, from);
  await settled();
};
/** Auto's turn, at work on the first AI it picked. */
const working = async (more: object = {}): Promise<{ d: QuotaDesk; id: string; first: Vendor; other: Vendor }> => {
  const d = await quotaDesk(temporaryFolder('quota-end'));
  const id = d.chat({ choice: { vendor: 'auto' }, ...more });
  await d.send(id, 'Fix the page', 'auto');
  const first = d.lastOf(id).vendor as Vendor;
  assert.equal(d.texts().length, 1);
  return { d, id, first, other: first === 'claude' ? 'codex' : 'claude' };
};
const reachOf = (d: QuotaDesk, vendor: Vendor): string | null => d.routing.whyNot(vendor, undefined, true, 'turn');

test('a process that dies saying the plan is used up marks its account, and the turn goes on with another AI', async () => {
  const { d, id, first, other } = await working();
  d.says(id, { type: 'text', text: 'Half of it' });
  await dies(d, id, LIMIT);
  assert.equal(reachOf(d, first), 'error.quotaOut');
  const last = d.lastOf(id);
  assert.deepEqual([last.status, last.vendor, last.movedFrom, last.error, last.reason], ['streaming', other, first, undefined, 'reason.moved.full']);
  assert.match(d.texts()[1] ?? '', /Fix the page[\s\S]*Half of it/);
});

test('with every AI out the reply of a process that died waits for the reset', async () => {
  const { d, id, first, other } = await working();
  d.out(other, NOW + 2 * HOUR);
  d.out(first, NOW + HOUR);
  await dies(d, id, LIMIT);
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).waitUntil], ['streaming', NOW + HOUR]);
});

test('a model the person picked says that its quota is over, with the way to go on, and the message it never took waits again', async () => {
  const d = await quotaDesk(temporaryFolder('quota-end'));
  const id = d.chat();
  await d.send(id, 'Fix the page', 'claude');
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'q', text: 'And the footer', choice: { vendor: 'claude' }, at: 1, sending: true, held: true }]));
  await dies(d, id, LIMIT);
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).error], ['error', 'error.quotaOut']);
  assert.ok(d.lastOf(id).recovery, 'its buttons still work after a restart');
  assert.equal(d.s.conversations.get(id)?.queued?.[0]?.sending, undefined);
});

test('a start that Codex refused, or one the person stopped, moves nothing', async () => {
  const d = await quotaDesk(temporaryFolder('quota-end'));
  const id = d.chat();
  await d.send(id, 'Fix the page', 'codex');
  await dies(d, id, 'Codex turn/start failed: usage limit reached');
  assert.equal(d.lastOf(id).error, 'Codex turn/start failed: usage limit reached');
  assert.equal(reachOf(d, 'codex'), null);

  const { d: other, id: stopped } = await working();
  other.s.conversations.edit(stopped, 'turns', (c) => void (c.stopped = true));
  await dies(other, stopped, LIMIT);
  assert.equal(other.texts().length, 1);
  assert.notEqual(other.lastOf(stopped).status, 'streaming');
});

for (const [how, end] of Object.entries({
  'its process dies': (d: QuotaDesk, id: string) => dies(d, id, 'the pipe broke'),
  'the turn fails': async (d: QuotaDesk, id: string) => (d.done(id, false), settled()),
  'its plan is used up too': (d: QuotaDesk, id: string) => dies(d, id, LIMIT),
  'its session is lost': (d: QuotaDesk, id: string) => dies(d, id, 'no rollout found for thread id x'),
})) {
  test(`a turn that moved is put back as it was when ${how} on the new AI`, async () => {
    const { d, id, first, other } = await working();
    const { reason } = d.lastOf(id);
    await dies(d, id, LIMIT);
    assert.equal(d.lastOf(id).vendor, other);
    await end(d, id);
    const last = d.lastOf(id);
    assert.deepEqual([last.status, last.error, last.vendor, last.reason, last.movedFrom], ['error', 'error.moveFailed', first, reason, undefined]);
    assert.equal(last.acts?.some((a) => a.what === 'act.recovery.moved'), false);
    assert.equal(d.s.turns.current(id), undefined);
    assert.equal(d.texts().length, 2, 'nothing else starts');
  });
}

test('a reply that was stopped while Faber looks for an AI with room stays stopped', async () => {
  const { d, id, first, other } = await working();
  const reply = d.lastOf(id).id;
  const stop = (): void => void d.s.conversations.message(id, reply, (m) => void (m.status = 'stopped'));
  d.out(first, NOW + HOUR);
  const looking = d.s.routing.recover(id, reply);
  stop();
  assert.equal(await looking, true);
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).vendor, d.texts().length], ['stopped', first, 1]);
});

test('the person\'s Stop on a turn that moved is a stop, not a move that failed', async () => {
  const { d, id, other } = await working();
  await dies(d, id, LIMIT);
  await d.call('interrupt', { id });
  d.done(id, false);
  await settled();
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).error, d.lastOf(id).vendor], ['stopped', undefined, other]);
});

test('with Keep going on, a second limit after a move is no failed move: the work waits for an AI with room', async () => {
  const { d, id, first, other } = await working({ area: 'project', projectId: 'p', keepGoing: { since: 1, turns: 0, switches: 0 } });
  await dies(d, id, LIMIT);
  assert.equal(d.lastOf(id).vendor, other);
  d.out(first, NOW + HOUR);
  d.out(other, NOW + 2 * HOUR);
  await dies(d, id, LIMIT);
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).error, d.lastOf(id).waitUntil], ['streaming', undefined, NOW + HOUR]);
});

/** A reply that ran out in an earlier Faber, whose file says nothing of who chose the model. */
const older = async (): Promise<{ d: QuotaDesk; id: string; ends: unknown[]; button: (name: 'wait_turn' | 'approve_credits', more?: object) => Promise<unknown> }> => {
  const d = await quotaDesk(temporaryFolder('quota-end'));
  const id = d.chat();
  d.s.conversations.append(id, [
    { id: 'q', role: 'user', text: 'Fix the page', at: 1 },
    { id: 'a', role: 'assistant', text: '', at: 2, status: 'error', error: 'error.quotaOut', vendor: 'claude', model: 'claude-haiku-5-5' },
  ]);
  const ends: unknown[] = [];
  d.s.news.on('turnEnded', (e) => ends.push(e));
  return { d, id, ends, button: (name, more = {}) => d.call(name, { id, turnId: 'a', ...more } as never) };
};
test('a reply that cannot wait that long ends its turn again only with Keep going on, which goes on from there', async () => {
  for (const on of [false, true]) {
    const { d, id, ends, button } = await older();
    if (on) d.s.conversations.edit(id, 'waits', (c) => void (c.keepGoing = { since: 1, turns: 0, switches: 0 } as never));
    for (const vendor of ['claude', 'codex'] as const) d.out(vendor, NOW + 100 * HOUR);
    await button('wait_turn');
    await settled();
    assert.deepEqual([d.lastOf(id).error, ends.length], ['error.quotaWait', on ? 1 : 0]);
  }
});

test('one stopped while Faber looks which AIs have room does not begin to wait', async () => {
  const { d, id, button } = await older();
  d.s.conversations.edit(id, 'waits', (c) => void Object.assign(c, { area: 'project', projectId: 'p', keepGoing: { since: 1, turns: 0, switches: 0 } }));
  d.out('claude', NOW + HOUR);
  const conversations = d.s.conversations as { folder: typeof d.s.conversations.folder };
  const { folder } = conversations;
  let looks = 0;
  conversations.folder = async (of) => {
    looks += 1;
    d.s.conversations.message(id, 'a', (m) => void (m.status = 'stopped'));
    return folder(of);
  };
  await button('wait_turn');
  assert.deepEqual([looks, d.lastOf(id).status, d.lastOf(id).waitUntil], [1, 'stopped', undefined]);
});

test('a reply of an earlier Faber waits for its own model alone, and one that can only be refused never begins again', async () => {
  const { d, id, ends, button } = await older();
  d.out('claude', NOW + 48 * HOUR);
  d.out('codex', NOW + HOUR);
  const from = d.told.length;
  await button('wait_turn');
  await settled();
  const last = d.lastOf(id);
  assert.deepEqual([last.status, last.error, last.reason, last.waitUntil, last.recovery?.by_hand], ['error', 'error.quotaWait', 'reason.waiting', NOW + 48 * HOUR, true]);
  assert.deepEqual(ends, [], 'it ended long ago');
  const said = d.told.slice(from).flatMap((e) => (e.type === 'message' ? [e.message] : []));
  assert.deepEqual([said.map((m) => m.status), said.some((m) => m.recovery)], [['error'], false], 'the screen never saw it at work, nor what it would send again');
});

test('with no other AI, one that cannot run at the level of the conversation refuses the message before it is saved', async () => {
  const d = await quotaDesk(temporaryFolder('quota-end'), ['gemini'], { settings: { permissions: 'dontAsk' } });
  const send = (id: string | null, text: string, access?: string) => keyOf(d.call('send', { req: { conversationId: id, area: 'chat', text, images: [], files: [], choice: { vendor: 'auto' } }, ...(access ? { access } : {}) } as never));
  const id = d.chat({ choice: { vendor: 'auto' } });
  await d.call('set_access', { id, level: 'plan' });
  const chats = () => [...d.s.conversations.loaded()].length;
  const before = chats();
  assert.equal(await send(id, 'Fix the page'), 'error.access.noAi');
  assert.equal(await send(null, 'Fix the page', 'plan'), 'error.access.noAi');
  assert.equal(await send(null, '/research The history of bread'), 'error.access.noAi', 'research runs in Plan');
  assert.deepEqual([d.s.conversations.get(id)?.messages, chats()], [[], before]);

  await d.call('set_access', { id, level: 'dontAsk' });
  assert.equal(await send(id, 'Fix the page'), 'ok');
  await settled();
  assert.equal(d.texts().length, 1);
  await send(id, 'And the footer');
  await d.call('set_access', { id, level: 'plan' });
  await settled();
  const c = d.s.conversations.get(id);
  assert.deepEqual([c?.messages.length, c?.queued?.map((q) => q.text)], [2, ['And the footer']], 'one that waited goes on waiting');
  assert.equal(await keyOf(d.call('send_queued', { id, turnId: c?.queued?.[0]?.id as string, cut: false })), 'error.access.noAi');
  await settled();
  const after = d.s.conversations.get(id);
  assert.deepEqual([after?.messages.length, after?.queued?.map((q) => q.text)], [2, ['And the footer']], 'also when the person sends it');
});

test('a message the process says it never took goes once to a new one, and to none after a Stop', async () => {
  const goes = async (d: QuotaDesk, id: string, again: boolean): Promise<void> => {
    d.says(id, { type: 'unsent', ...(again ? { again } : {}) });
    await dies(d, id, 'the pipe broke');
  };
  const { d, id } = await working();
  await goes(d, id, true);
  assert.deepEqual([d.texts().length, d.lastOf(id).status, d.lastOf(id).error], [2, 'streaming', undefined]);
  assert.equal(d.texts()[1], d.texts()[0]);
  await goes(d, id, true);
  assert.deepEqual([d.texts().length, d.lastOf(id).status, d.lastOf(id).error], [2, 'error', 'the pipe broke']);

  const other = await working();
  await goes(other.d, other.id, false);
  assert.deepEqual([other.d.texts().length, other.d.lastOf(other.id).status], [1, 'error'], 'whoever does not say that it may go again');

  const stopped = await working();
  stopped.d.s.conversations.edit(stopped.id, 'turns', (c) => void (c.stopped = true));
  await goes(stopped.d, stopped.id, true);
  assert.equal(stopped.d.texts().length, 1);
  assert.notEqual(stopped.d.lastOf(stopped.id).status, 'streaming');
});

test('the second try of a reply is never made again by itself, though its session was lost before a word', async () => {
  const { d, id, first } = await working();
  // Only the model that ran is out: another of the same AI goes on.
  const { reason } = d.lastOf(id);
  d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.pace = { kind: 'learned' } as never));
  assert.equal(await d.s.routing.recover(id, d.lastOf(id).id), true);
  assert.deepEqual([d.texts().length, d.lastOf(id).vendor, d.lastOf(id).status], [2, first, 'streaming']);
  assert.deepEqual([d.lastOf(id).reason, d.lastOf(id).pace?.kind === 'learned'], [reason, false], 'it was not learning that lifted this model');
  await dies(d, id, 'no rollout found for thread id x');
  assert.deepEqual([d.texts().length, d.lastOf(id).status, d.lastOf(id).error], [2, 'error', 'error.sessionLost']);
});

test('a reply that goes on with its own AI keeps why that one was chosen', async () => {
  const { d, id, button } = await older();
  d.s.conversations.message(id, 'a', (m) => void (m.reason = 'reason.route.code.hard'));
  d.routing.signals('claude', { billing: 'subscription', paidFallback: true, reach: { out: null } });
  await button('approve_credits', { vendor: 'claude' });
  await settled();
  assert.deepEqual([d.lastOf(id).status, d.lastOf(id).reason, d.lastOf(id).vendor], ['streaming', 'reason.route.code.hard', 'claude']);
});
