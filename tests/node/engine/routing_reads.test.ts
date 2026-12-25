// The router's read of a request: how long a send waits for it, how often a draft is read, and when nobody is asked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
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

test('a first send waits for the read of its draft only as long as its budget', async () => {
  const d = await desk();
  d.answers.ask = () => new Promise(() => {});
  await typing(d, 'why is the sky blue today');
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  const got: { pick?: Awaited<ReturnType<typeof d.route>> } = {};
  const routing = d.route('c', 'why is the sky blue today').then((p) => (got.pick = p));
  await settle();
  d.clock.tick(999);
  await settle();
  assert.equal(got.pick, undefined, 'it waits');
  d.clock.tick(1);
  await routing;
  assert.deepEqual([got.pick!.reason, d.last('c').acts?.[0]?.why, d.asked.length], ['reason.autoImmediate', 'act.why.routerTimeout', 1]);
});

test('a read of the draft that answers inside the budget is the one the send uses, with no second question', async () => {
  const d = await desk();
  const answer = Promise.withResolvers<string | null>();
  d.answers.ask = () => answer.promise;
  await typing(d, 'why is the sky blue today');
  d.sent('c', 'why is the sky blue today', { area: 'chat' });
  const routing = d.route('c', 'why is the sky blue today');
  await settle();
  d.clock.tick(300);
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
