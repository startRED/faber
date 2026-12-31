// When Auto gives a message to Antigravity, and when it never does.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Fail } from '../../../src/shared/failure.ts';
import { routingDesk, settle, until } from './support/routing_desk.ts';
import { temporaryFolder } from '../temp.ts';

test('an unknown tier stays unconfirmed, a nameless tier clears the plan and sign-out removes usage and choices', async () => {
  let tier: { id: string; name?: string } | undefined = { id: 'free-tier', name: 'Free' };
  const d = await routingDesk({
    installed: ['gemini'], dataDir: temporaryFolder('agy-account'),
    answers: (m) => (m as { id: number }).id === 1 ? [{ id: 1, result: {} }]
      : tier ? [{ id: 2, result: { sessionId: 's', _meta: { antigravity: { tier } } } }]
      : [{ id: 2, error: { code: -32000, message: 'Authentication required' } }],
  });
  const usage = () => d.port.usage().find((u) => u.vendor === 'gemini');
  assert.equal(await d.port.account('gemini'), 'signedIn');
  assert.deepEqual([usage()?.plan, usage()?.billingUnknown], ['Free', true]);
  tier = { id: 'g1-pro-tier' };
  assert.equal(await d.port.account('gemini'), 'signedIn');
  assert.equal(usage()!.plan, null);
  assert.ok(d.port.vendors().includes('gemini'));
  tier = undefined;
  assert.equal(await d.port.account('gemini'), 'signedOut');
  assert.equal(usage(), undefined);
  assert.equal(d.port.vendors().includes('gemini'), false);
});

const AUTO = { vendor: 'auto' } as const;
/** All three connected, and Claude and Codex with no room left. */
const threeFull = async (options: Parameters<typeof routingDesk>[0] = {}) => {
  const d = await routingDesk({ installed: ['claude', 'codex', 'gemini'], settings: { permissions: 'ask' }, ...options });
  for (const vendor of ['claude', 'codex', 'gemini'] as const) d.subscribe(vendor, vendor === 'gemini' ? 0.1 : 1);
  return d;
};

test('Auto gives a chat to Antigravity when it is the only one of three connected AIs with room', async () => {
  const d = await threeFull();
  assert.deepEqual(d.port.vendors(), ['claude', 'codex', 'gemini']);
  assert.equal(d.port.fallback(AUTO, 'chat').vendor, 'gemini');
  d.sent('c', 'Ask a simple question', { area: 'chat' });
  assert.equal((await d.route('c', 'Ask a simple question'))?.vendor, 'gemini');
});

test('Auto starts nothing on Antigravity while it is signed out or out of quota, even with no other AI free', async () => {
  for (const why of ['signed out', 'out of quota'] as const) {
    const d = await routingDesk({ installed: ['claude', 'codex', 'gemini'], settings: { permissions: 'ask' } });
    for (const vendor of ['claude', 'codex'] as const) d.subscribe(vendor, 1);
    if (why === 'out of quota') {
      d.subscribe('gemini');
      d.port.limited('gemini', 'reason.fail.limit');
    }
    await settle();
    d.sent('c', 'Ask a simple question', { area: 'chat' });
    assert.notEqual((await d.route('c', 'Ask a simple question').catch(() => undefined))?.vendor, 'gemini', why);
    assert.equal(d.port.vendors().includes('gemini'), why === 'out of quota', `${why}: an installed one with no account is not a choice`);
  }
});

test('a research turn, which runs in Plan, goes to another AI even where Antigravity is the usual pick, and the default stays', async () => {
  const d = await threeFull();
  d.s.approvals.mode = () => 'plan';
  d.sent('c', '/research Which batteries last longer?', { area: 'chat' });
  const pick = await d.route('c', 'Which batteries last longer?');
  assert.notEqual(pick?.vendor, 'gemini');
  assert.equal(d.s.store.settings.now().permissions, 'ask');
});

test('a research turn with only Antigravity says no AI can run at its level', async () => {
  const d = await routingDesk({ installed: ['gemini'], settings: { permissions: 'ask' } });
  d.subscribe('gemini');
  d.s.approvals.mode = () => 'plan';
  d.sent('c', '/research Which batteries last longer?', { area: 'chat' });
  await assert.rejects(d.route('c', 'Which batteries last longer?'), (e) => e instanceof Fail && e.key === 'error.access.noAi');
});

test('the connected AIs, and who answers, follow the programs found now, with no new engine', async () => {
  const installed: ('claude' | 'codex')[] = [];
  const d = await routingDesk({ installed });
  assert.deepEqual(d.port.vendors(), []);
  installed.push('claude');
  d.subscribe('claude');
  assert.deepEqual(d.port.vendors(), ['claude']);
  assert.equal(d.port.fallback({ vendor: 'claude' }, 'chat').vendor, 'claude');
  installed.splice(0, 1, 'codex');
  d.subscribe('codex');
  assert.deepEqual(d.port.vendors(), ['codex']);
  assert.equal(d.port.fallback(AUTO, 'chat').vendor, 'codex');
});

test('an Antigravity that did not answer at the start is asked again, until it says who is signed in', async () => {
  let busy = true;
  const d = await routingDesk({
    installed: ['gemini'], dataDir: temporaryFolder('agy-start'), settings: { setup: 'done' as never },
    answers: (m) => (m as { id: number }).id === 1 ? [busy ? { id: 1, error: { code: 1, message: 'busy' } } : { id: 1, result: {} }]
      : [{ id: 2, result: { sessionId: 's', _meta: { antigravity: { tier: { id: 'free-tier', name: 'Free' } } } } }],
  });
  const asked = () => d.opened.length;
  await until('the check of the start', () => asked() === 1);
  await settle();
  assert.equal(d.port.vendors().includes('gemini'), false);
  assert.equal(d.port.fallback({ vendor: 'gemini', model: 'gemini-4-neon' }, 'chat').vendor, 'gemini', 'the person may choose it meanwhile');
  assert.throws(() => d.port.fallback(AUTO, 'chat'), { key: 'error.noSubscription' }, 'and Auto may not');
  busy = false;
  await until('the second check', () => (d.clock.tick(15_000), asked() === 2));
  await until('its account', () => d.port.vendors().includes('gemini'));
  d.clock.tick(3_600_000);
  await settle();
  assert.equal(asked(), 2, 'one that answered is not asked again');
});
