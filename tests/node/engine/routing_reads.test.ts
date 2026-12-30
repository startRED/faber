// The router's read of a request: how long a send waits for it, how often a draft is read, and when nobody is asked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROUTE_BUDGET } from '../../../src/engine/auto/guess.ts';
import { NOW, routingDesk, type RoutingDesk, settle } from './support/routing_desk.ts';

const AUTO = { vendor: 'auto' } as const;
const verdict = (kind: string, difficulty: string): string => JSON.stringify({ kind, difficulty, check: 'glance', scope: 'tight', confidence: 0.95 });
const typing = async (d: RoutingDesk, text: string, conversationId?: string): Promise<void> => {
  await d.module.handlers.route_draft!({ req: { ...(conversationId && { conversationId }), area: 'chat', projectId: null, choice: AUTO }, text } as never, undefined as never);
  await settle();
};
const desk = async (options: Parameters<typeof routingDesk>[0] = {}) => {
  const d = await routingDesk(options);
  d.subscribe('claude');
  d.subscribe('codex');
  return d;
};

test('a router that fails on a later message keeps the model the conversation has and says it was not in time', async () => {
  const d = await desk();
  d.answers.ask = async () => verdict('chat', 'easy');
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  const first = (await d.route('c', 'why is the sky blue today'))!;
  const before = { ...d.last('c'), status: 'done' as const, effort: first.effort };
  d.answers.ask = async () => null;
  d.sent('c', 'A harder follow-up', { area: 'chat', sessions: { [first.vendor]: 'kept' } }, [before]);
  await typing(d, 'A harder follow-up', 'c');
  const second = (await d.route('c', 'A harder follow-up'))!;
  assert.equal(second.model, first.model);
  assert.equal(d.last('c').acts?.[0]?.why, 'act.why.routerTimeout');
});

test('with only a model of two measured efforts the router is still asked, and the strongest row answers', async () => {
  const d = await routingDesk({ installed: ['codex'], codexModels: [{ id: 'gpt-6-luna', label: 'Luna', isDefault: true }] });
  d.subscribe('codex');
  d.answers.ask = async () => verdict('chat', 'easy');
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  const pick = (await d.route('c', 'why is the sky blue today'))!;
  assert.deepEqual([d.asked.length, pick.model, pick.effort, pick.reason], [1, 'gpt-6-luna', 'high', 'reason.route.chat.easy']);
});

test('with no model the router could pick between, nobody is asked and Auto says only that it is Auto', async () => {
  const d = await routingDesk({ installed: ['codex'], codexModels: [] });
  d.subscribe('codex');
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  const pick = (await d.route('c', 'why is the sky blue today'))!;
  assert.deepEqual([d.asked.length, pick.reason], [0, 'reason.autoOnly']);
});

test('a draft is read at most twice while it is typed, and sending starts the count again', async () => {
  const d = await desk();
  d.answers.ask = async () => verdict('chat', 'easy');
  for (const words of ['Why', 'Why is the', 'Why is the sky', 'Why is the sky blue at noon']) await typing(d, words);
  assert.equal(d.asked.length, 2);
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  await d.route('c', 'why is the sky blue today');
  const before = { ...d.last('c'), status: 'done' as const, effort: 'low' as const };
  d.sent('c', 'And at sunset, then', { area: 'chat', sessions: { claude: 'kept' } }, [before]);
  Object.assign(d.last('c'), { status: 'done' });
  const sent = d.asked.length;
  for (const words of ['And', 'And at', 'And at sunset', 'And at sunset, then']) await typing(d, words, 'c');
  assert.equal(d.asked.length - sent, 2);
  // The same conversation's box, after its own message went out.
  d.sent('c', 'And at sunset, then', { area: 'chat', sessions: { claude: 'kept' } }, [before]);
  await d.route('c', 'And at sunset, then');
  const again = d.asked.length;
  for (const words of ['Now', 'Now at', 'Now at night', 'Now at night, please']) await typing(d, words, 'c');
  assert.equal(d.asked.length - again, 2);
});

test('with reading the draft turned off nothing typed leaves the box, and only what is sent is read', async () => {
  const d = await desk();
  d.s.switches.automatic = (name: string) => name !== 'readDraft';
  d.answers.ask = async () => verdict('chat', 'easy');
  await typing(d, 'why is the sky blue today');
  assert.equal(d.asked.length, 0);
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  await d.route('c', 'why is the sky blue today');
  assert.equal(d.asked.length, 1);
});

test('returning to the draft being read cancels the queued edit and saves the second read', async () => {
  const d = await desk();
  const first = Promise.withResolvers<string>();
  d.answers.ask = () => first.promise;
  const original = 'why is the sky blue today';
  await typing(d, original);
  await typing(d, 'explain a different question instead');
  await typing(d, original);
  first.resolve(verdict('chat', 'easy'));
  await settle();
  assert.equal(d.asked.length, 1);
  await typing(d, 'why does the moon look red at night');
  assert.equal(d.asked.length, 2);
});

test('a first send waits for the read of its draft only as long as its budget', async () => {
  const d = await desk();
  d.answers.ask = () => new Promise(() => {});
  await typing(d, 'why is the sky blue today');
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  const got: { pick?: Awaited<ReturnType<typeof d.route>> } = {};
  const routing = d.route('c', 'why is the sky blue today').then((p) => (got.pick = p));
  await settle();
  d.clock.tick(ROUTE_BUDGET - 1);
  await settle();
  assert.equal(got.pick, undefined, 'it waits');
  d.clock.tick(1);
  await routing;
  assert.deepEqual([got.pick!.reason, d.last('c').acts?.[0]?.why, d.asked.length], ['reason.autoImmediate', 'act.why.routerTimeout', 1]);
});

test('two first messages sent together each get their own read', async () => {
  const d = await desk();
  const answers = new Map<string, (said: string | null) => void>();
  d.answers.ask = (question) => new Promise((done) => {
    answers.set(question.text, done);
    question.stop?.addEventListener('abort', () => done(null));
  });
  const texts = { a: 'why is the sky blue today', b: 'prove that there are infinitely many primes' };
  for (const [id, text] of Object.entries(texts)) d.sent(id, text, { area: 'chat' });
  const routing = Object.entries(texts).map(([id, text]) => d.route(id, text));
  await settle();
  answers.get(texts.a)?.(verdict('chat', 'easy'));
  answers.get(texts.b)?.(verdict('math', 'hard'));
  assert.deepEqual((await Promise.all(routing)).map((pick) => pick?.reason), ['reason.route.chat.easy', 'reason.route.math.hard']);
});

test('a cheap model that gives no verdict hands the read to the next one', async () => {
  const d = await desk();
  d.answers.ask = async ({ vendor }) => (vendor === 'claude' ? 'not a verdict' : verdict('chat', 'easy'));
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  const pick = await d.route('c', 'why is the sky blue today');
  assert.deepEqual([d.asked.map(({ vendor }) => vendor), pick?.reason], [['claude', 'codex'], 'reason.route.chat.easy']);
});

test('a late read survives what another conversation sends, and one made with files is not another message\'s', async () => {
  const d = await desk();
  const reads: { stopped: () => boolean }[] = [];
  d.answers.ask = (question) => {
    reads.push({ stopped: () => question.stop?.aborted === true });
    return new Promise(() => {});
  };
  const send = async (conversation: string, text: string, attached: number): Promise<void> => {
    d.sent(conversation, text, { area: 'chat' });
    const routing = d.port.route({ conversation, text, attached, fileBytes: 0 });
    await settle();
    d.clock.tick(ROUTE_BUDGET);
    await routing;
  };
  await send('a', 'why is the sky blue today', 1);
  await send('b', 'why is the sky blue today', 0);
  assert.deepEqual([reads.length, reads.map(({ stopped }) => stopped())], [2, [false, false]]);
});

test('one late read counts for every conversation that waited for it, and closing ends every read under way', async () => {
  const d = await desk();
  const stops: (AbortSignal | undefined)[] = [];
  const answer = Promise.withResolvers<string | null>();
  d.answers.ask = ({ stop }) => {
    stops.push(stop);
    return stops.length === 1 ? answer.promise : new Promise(() => {});
  };
  const text = 'prove that there are infinitely many primes';
  await typing(d, text);
  for (const id of ['a', 'b']) d.sent(id, text, { area: 'chat' });
  const picks = Promise.all(['a', 'b'].map((id) => d.route(id, text)));
  await settle();
  d.clock.tick(ROUTE_BUDGET);
  const [first] = await picks;
  await typing(d, 'something else entirely, for another day');
  assert.equal(stops.length, 2);
  answer.resolve(verdict('math', 'hard'));
  await settle();
  for (const id of ['a', 'b']) {
    const before = { ...d.last(id), status: 'done' as const, effort: first!.effort };
    d.sent(id, 'And now in one line', { area: 'chat', sessions: { [first!.vendor]: 'kept' } }, [before]);
    assert.equal((await d.route(id, 'And now in one line'))?.reason, 'reason.autoLate');
  }
  await d.module.stop?.();
  assert.equal(stops[1]?.aborted, true);
});

test('a read nobody waits for any more is not the answer to the same words sent first elsewhere', async () => {
  const d = await desk();
  d.answers.ask = async () => verdict('chat', 'easy');
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  const first = (await d.route('c', 'why is the sky blue today'))!;
  const before = { ...d.last('c'), status: 'done' as const, effort: first.effort };
  d.answers.ask = ({ stop }) => new Promise((done) => stop?.addEventListener('abort', () => done(null)));
  await typing(d, 'prove that there are infinitely many primes', 'c');
  await typing(d, 'something else entirely, for another day');
  d.sent('c', 'prove that there are infinitely many primes', { area: 'chat', sessions: { [first.vendor]: 'kept' } }, [before]);
  await d.route('c', 'prove that there are infinitely many primes');
  assert.ok(d.asked.at(-1)?.text.includes('something else entirely'), 'a draft that waited for its turn is read now');
  d.answers.ask = async () => verdict('math', 'hard');
  d.sent('new', 'prove that there are infinitely many primes', { area: 'chat' });
  assert.equal((await d.route('new', 'prove that there are infinitely many primes'))?.reason, 'reason.route.math.hard');
});

test('a read of the draft that answers inside the budget is the one the send uses, with no second question', async () => {
  const d = await desk();
  const answer = Promise.withResolvers<string | null>();
  d.answers.ask = () => answer.promise;
  await typing(d, 'why is the sky blue today');
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  const routing = d.route('c', 'why is the sky blue today');
  await settle();
  // What a read from a cold start takes, which a pasted message has to wait for.
  d.clock.tick(4500);
  answer.resolve(verdict('chat', 'easy'));
  const pick = (await routing)!;
  assert.deepEqual([pick.reason, d.asked.length], ['reason.route.chat.easy', 1]);
});

test('what Auto learned never changes the model or the effort of a conversation under way', async () => {
  const second = async (lifted: boolean) => {
    const d = await routingDesk({ installed: ['claude'] });
    d.subscribe('claude', 0.45);
    if (lifted) d.disk.learned = { kinds: { code: { marks: [], lifted: true, at: NOW } } };
    d.answers.ask = async () => verdict('chat', 'easy');
    d.sent('c', 'why is the sky blue today', { area: 'chat' });
    const first = (await d.route('c', 'why is the sky blue today'))!;
    const before = { ...d.last('c'), status: 'done' as const, effort: first.effort };
    d.answers.ask = async () => verdict('code', 'medium');
    d.sent('c', 'Now refactor my billing service', { area: 'chat', sessions: { claude: 'kept' } }, [before]);
    await typing(d, 'Now refactor my billing service', 'c');
    const pick = (await d.route('c', 'Now refactor my billing service'))!;
    return [pick.model, pick.effort, d.last('c').pace?.kind];
  };
  const [usual, lifted] = [await second(false), await second(true)];
  assert.deepEqual(lifted, usual);
  assert.notEqual(lifted[2], 'learned');
});
