// The router's reads of what is typed, around sending, queueing and the messages that follow: what is read, what is thrown
// away without spending on it, and what a later message keeps when nothing read it in time.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import type { Message, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';
import { standIns } from './support/modules.ts';
import { DAY, NOW, type RoutingDesk, routingDesk, settle } from './support/routing_desk.ts';

const AUTO = { vendor: 'auto' } as const;
const folder = temporaryFolder('auto-drafts');
const dropped: string[] = [];
/** The routing of the desk, with the reads of the queue noted. */
const tracked: ModuleFactory<'routing'> = (s) => {
  const { port } = (standIns.routing as ModuleFactory<'routing'>)(s);
  const queued = { sent: () => {}, tidy: () => {}, apart: () => [], newSubject: () => false, drop: (message: string) => void dropped.push(message) };
  return { port: Object.assign(port, { queued }) };
};
const CALL = { outside: false, checkRevoked: () => {} };
const verdict = (kind: string, difficulty: string, more: object = {}): string => JSON.stringify({ kind, difficulty, check: 'glance', scope: 'tight', confidence: 0.95, ...more });
const type = async (d: RoutingDesk, id: string, text: string): Promise<void> => {
  Object.assign(d.s.conversations, { open: async (one: string) => d.records.get(one) });
  await d.module.handlers.route_draft?.({ req: { conversationId: id, area: 'chat', choice: AUTO }, text } as never, CALL);
  await settle();
};
const texts = (d: RoutingDesk) => d.asked.map((one) => one.text);
/** A chat whose first answer is done: its next message may be read while it is typed. */
const chat = (d: RoutingDesk, id: string, more: Partial<Message> = {}): void => {
  d.sent(id, 'Why is the sky blue?', { area: 'chat' });
  Object.assign(d.last(id), { vendor: 'claude', model: 'claude-sonnet-5-6', effort: 'medium', reason: 'reason.route.chat.easy', status: 'done', ...more });
};
const queue = (d: RoutingDesk, id: string, text: string, message = 'queued'): void => {
  const record = d.records.get(id) as { queued?: unknown[] };
  record.queued = [...(record.queued ?? []), { id: message, text, choice: AUTO, at: 1 }];
  d.port.queued.sent(id);
};
const desk = async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  return d;
};

test('a message sent into the queue throws away the draft of its conversation that waited to be read, and no other', async () => {
  for (const owner of ['c', 'other']) {
    const d = await desk();
    chat(d, 'c');
    chat(d, 'other');
    const first = Promise.withResolvers<string | null>();
    d.answers.ask = () => first.promise;
    await type(d, 'c', 'Reply with just the word pong');
    await type(d, owner, 'A queued draft');
    assert.equal(d.asked.length, 1, 'one read at a time');
    queue(d, 'c', 'A queued followup');
    first.resolve(verdict('chat', 'easy'));
    await settle();
    assert.equal(d.asked.length, owner === 'c' ? 1 : 2, `draft of ${owner}: sending spends nothing on its own`);
  }
});

test('Send throws away the waiting draft of that conversation only', async () => {
  for (const owner of ['c', 'other']) {
    const d = await desk();
    chat(d, 'c');
    chat(d, 'other');
    const first = Promise.withResolvers<string | null>();
    d.answers.ask = () => first.promise;
    await type(d, 'c', 'Something being typed');
    await type(d, owner, 'A queued draft');
    d.sent('c', 'queued', { area: 'chat', sessions: { claude: 'kept' } }, [{ ...d.records.get('c')?.messages.at(-1) }]);
    await d.route('c', 'queued');
    first.resolve(verdict('chat', 'easy'));
    await settle();
    assert.equal(d.asked.length, owner === 'c' ? 1 : 2, owner);
  }
});

test('a draft is read at most twice, a Send gives it its count again, queued or not, and a removed chat keeps none', async () => {
  const d = await desk();
  chat(d, 'c');
  d.answers.ask = async () => verdict('chat', 'easy');
  const drafts = async (...words: string[]) => {
    for (const text of words) await type(d, 'c', text);
    return d.asked.length;
  };
  assert.equal(await drafts('one draft', 'two drafts', 'three drafts'), 2);
  queue(d, 'c', 'sent while busy');
  assert.equal(await drafts('four drafts', 'five drafts', 'six drafts'), 4);
  d.s.news.say('gone', { conversation: 'c', removed: true });
  assert.equal(await drafts('seven drafts'), 5);
});

/** Routes one message of the chat as `turns` does, and ends its reply. */
const say = async (d: RoutingDesk, text: string) => {
  const before = d.records.get('c')?.messages ?? [];
  d.sent('c', text, { area: 'chat', sessions: before.length ? { claude: 'kept' } : {} }, before);
  d.records.get('c')!.messages.splice(0, before.length, ...before);
  const pick = await d.route('c', text);
  Object.assign(d.last('c'), { model: pick?.model ?? undefined, effort: pick?.effort, status: 'done' });
  return { pick, reply: d.last('c') };
};
const HARD = 'Now refactor my billing service';
const PONG = 'Reply with just the word pong';
for (const path of ['pending draft', 'cold follow-up', 'one row left'] as const) {
  test(`a second message nothing read in time keeps the first one's model and reason, and the third is read again (${path})`, async () => {
    const d = await desk();
    const late = Promise.withResolvers<string | null>();
    d.answers.ask = async (question) => (question.text.includes(HARD) ? verdict('code', 'hard') : question.text.includes(PONG) ? late.promise : verdict('chat', 'easy'));
    const first = await say(d, 'In one sentence, why is the sky blue?');
    assert.equal(first.reply.reason, 'reason.route.chat.easy');
    const rows = (used: number) => {
      for (const window of ['seven_day_fable', 'seven_day_opus', 'seven_day_sonnet']) d.port.quota('claude', { window, used, resetsAt: NOW + (used === 1 ? DAY : 2 * DAY) });
    };
    if (path === 'pending draft') await type(d, 'c', PONG);
    if (path === 'one row left') rows(1);
    const second = await say(d, PONG);
    assert.deepEqual([second.reply.model, second.reply.reason, second.reply.acts?.[0]?.why], [first.reply.model, first.reply.reason, first.reply.reason]);
    late.resolve(verdict('code', 'hard'));
    await settle();
    assert.equal(second.reply.model, first.reply.model, 'a late read cannot change the sent turn');
    if (path === 'one row left') rows(0);
    await type(d, 'c', HARD);
    const third = await say(d, HARD);
    assert.equal(third.pick?.vendor, 'claude' satisfies Vendor);
    assert.equal(third.reply.reason, 'reason.route.code.hard');
    assert.notEqual(third.reply.model, first.reply.model);
    assert.equal(first.reply.reason, 'reason.route.chat.easy');
  });
}

test('with no verdict a later message keeps the reason the conversation had', async () => {
  for (const reason of ['reason.autoDefault', 'reason.autoOnly', 'reason.route.code.hard']) {
    const d = await desk();
    chat(d, 'c', { reason });
    d.sent('c', 'later', { area: 'chat', sessions: { claude: 'kept' } }, [{ ...d.records.get('c')?.messages.at(-1) }]);
    const pick = await d.route('c', 'later');
    assert.deepEqual([pick?.reason, d.last('c').reason, d.last('c').acts?.at(-1)?.why], [reason, reason, reason]);
  }
});

test('a conversation a plan limit moved is read no more, neither typed nor sent', async () => {
  const d = await desk();
  chat(d, 'c', { reason: 'reason.moved.limit' });
  d.answers.ask = async () => verdict('code', 'hard');
  await type(d, 'c', HARD);
  d.sent('c', HARD, { area: 'chat', sessions: { claude: 'kept' } }, [{ ...d.records.get('c')?.messages.at(-1) }]);
  await d.route('c', HARD);
  assert.equal(d.asked.length, 0);
});

test('what was read of a waiting message is kept while it waits and dropped with it', async () => {
  const d = await desk();
  chat(d, 'c');
  d.answers.ask = async () => verdict('chat', 'easy', { new_subject: true });
  await type(d, 'c', 'What about the moon?');
  queue(d, 'c', 'What about the moon?');
  const { queued } = d.port;
  assert.equal(queued.newSubject('queued'), true);
  assert.equal(queued.newSubject('nothing read'), false);
  queued.tidy('c');
  assert.equal(queued.newSubject('queued'), true, 'it still waits');
  queued.drop('queued');
  assert.equal(queued.newSubject('queued'), false, 'its words changed');
  queue(d, 'c', 'What about the moon?', 'queued');
  await type(d, 'c', 'What about the moon?');
  (d.records.get('c') as { queued?: unknown[] }).queued = [];
  queued.tidy('c');
  assert.equal(queued.newSubject('queued'), false);
});

test('with every account out of quota nobody is asked to read the request', async () => {
  const d = await routingDesk();
  for (const vendor of ['claude', 'codex'] as const) {
    d.subscribe(vendor);
    d.port.quota(vendor, { window: 'five_hour', used: 1, resetsAt: NOW + 3600 });
  }
  d.answers.ask = async () => verdict('code', 'hard');
  d.sent('c', 'Test this carefully, please, all of it.');
  await d.route('c', 'Test this carefully, please, all of it.');
  assert.equal(d.asked.length, 0);
});

test('Antigravity enters Auto only signed in on a paid tier, and leaves it while its quota is out', async () => {
  const d = await routingDesk({ installed: ['gemini'], settings: { permissions: 'dontAsk' } });
  const allowed = () => d.port.whyNot('gemini', undefined, false, 'turn');
  const rows = () => d.port.vendors().includes('gemini') && allowed() === null;
  d.port.signals('gemini', { billing: 'subscription' });
  assert.equal(allowed(), 'error.billedPerUse', 'billing alone does not confirm the sign-in');
  d.port.signals('gemini', { billing: 'subscription', plan: 'Pro', paidFallback: false });
  assert.equal(rows(), true, 'the tier is enough without a quota reading');
  d.port.limited('gemini', 'quota exceeded');
  assert.equal(allowed(), 'error.quotaOut');
  d.clock.tick(DAY * 1000);
  assert.equal(allowed(), null, 'the wait is over');
});

test('a message that joins a reply a plan limit moved leaves its new reply moved, so Auto stays out of it', async () => {
  const d = await openDesk({ folder });
  const { id } = await d.working('chat');
  d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.reason = 'reason.moved.limit'));
  await d.s.turns.send({ area: 'chat', conversationId: id, text: 'and this too', images: [], files: [], choice: { vendor: 'claude' } } as never);
  d.says(id, { type: 'mainIdle' } as never);
  await settled();
  d.says(id, { type: 'injected', tag: d.s.conversations.get(id)?.queued?.[0]?.id ?? '' } as never);
  assert.deepEqual([d.s.conversations.get(id)?.messages.length, d.lastOf(id).reason], [4, 'reason.moved.limit']);
});

test('a message whose words were changed in the queue loses what was read of the old ones', async () => {
  const d = await openDesk({ folder, replaced: { routing: tracked } });
  const { id } = await d.working('chat');
  await d.s.turns.send({ area: 'chat', conversationId: id, text: 'old words', images: [], files: [], choice: { vendor: 'claude' } } as never);
  const turnId = d.s.conversations.get(id)?.queued?.[0]?.id ?? '';
  await d.call('edit_queued', { id, turnId, text: 'new words' });
  assert.deepEqual(dropped, [turnId]);
});
